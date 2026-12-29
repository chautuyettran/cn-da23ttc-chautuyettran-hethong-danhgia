const { randomBytes } = require('node:crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const models = require('../models');
const { authenticate, requireRole } = require('../middleware/auth');
const {
  normalizeEmail, isRoleEmailValid, accountEmailError,
  managedAccountPasswordSchema, studentIdFromEmail
} = require('../validators/account');
const { evaluationPolicySchema, submissionScopeKey } = require('../validators/policy');
const { toCsv } = require('../utils/csv');
const { formatVietnamDate } = require('../utils/date-format');
const { activeQuestionFilter } = require('../utils/survey-questions');
const { summarizeSurveyResponses } = require('../utils/survey-review');
const { isSurveyOpen, isSurveyReviewAvailable } = require('../utils/survey-status');
const { isValidCourseSurveySchedule } = require('../utils/course-survey-schedule');
const { decryptPassword, randomPassword } = require('../services/password-recovery');
const { pool } = require('../config/mysql');
const { TVU_MAJOR_SOURCE_URL, fetchTvuUndergraduateMajors } = require('../services/tvu-catalog');

const router = express.Router();
router.use(authenticate);
const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const accountIdSchema = z.string().regex(/^(?:[a-f\d]{24}|[0-9]{9})$/i);
const institutionalCodeSchema = z.union([
  z.string().trim().regex(/^\d{1,20}$/),
  z.literal('')
]).optional().default('');
const nameSchema = z.string().trim().min(1).max(150);
const resources = {
  lecturers: { model: models.Lecturer, fields: ['full_name', 'department', 'email'] },
  courses: {
    model: models.Course,
    fields: ['code', 'title', 'description', 'survey_starts_at', 'survey_ends_at']
  },
  majors: { model: models.Major, fields: ['code', 'title', 'faculty', 'description', 'is_active'] },
  'course-questions': {
    model: models.CourseQuestion,
    fields: ['course_id', 'text', 'description', 'question_type', 'is_required', 'is_active']
  },
  classes: { model: models.ClassSection, fields: ['code', 'name', 'academic_year'] },
  questions: { model: models.SurveyQuestion, fields: ['text', 'department', 'question_type'] },
  'lecturer-questions': {
    model: models.LecturerQuestion,
    fields: ['text', 'description', 'is_required', 'is_active']
  }
};
function badRequest(res, error) {
  return res.status(400).json({ error });
}

function asId(value) {
  return accountIdSchema.safeParse(String(value || '')).success
    ? String(value)
    : null;
}

function serialize(doc) {
  if (!doc) return doc;
  const data = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const output = { ...data, id: String(data._id) };
  delete output._id;
  delete output.__v;
  return output;
}

function userView(user) {
  return { id: String(user._id), name: user.full_name, email: user.email, role: user.role };
}

async function lecturerCodes(lecturers) {
  const lecturerIds = [...new Set(lecturers
    .filter(Boolean)
    .map((lecturer) => String(lecturer._id || lecturer)))];
  if (!lecturerIds.length) return new Map();
  const users = await models.User.find({ lecturer_id: { $in: lecturerIds } })
    .select('lecturer_id institutional_code').lean();
  return new Map(users.map((user) => [String(user.lecturer_id), user.institutional_code || '']));
}

function duplicateError(error) {
  return error?.code === 11000;
}

async function setCourseMajors(courseId, majorIds, connection = pool) {
  const ids = [...new Set(majorIds)];
  if (ids.length > 1) {
    const error = new Error('Mỗi học phần chỉ được gắn với một chuyên ngành.');
    error.status = 400;
    throw error;
  }
  if (ids.length) {
    const [rows] = await connection.execute(
      `SELECT id FROM majors WHERE id IN (${ids.map(() => '?').join(', ')})`,
      ids
    );
    if (rows.length !== ids.length) {
      const error = new Error('Một chuyên ngành được chọn không tồn tại.');
      error.status = 400;
      throw error;
    }
  }
  await connection.execute('DELETE FROM course_majors WHERE course_id = ?', [courseId]);
  if (ids.length) {
    await connection.query(
      'INSERT INTO course_majors (course_id, major_id) VALUES ?',
      [ids.map((majorId) => [courseId, majorId])]
    );
  }
}

async function courseMajorMap(courseIds) {
  if (!courseIds.length) return new Map();
  const [rows] = await pool.execute(
    `SELECT cm.course_id, m.id, m.code, m.title
     FROM course_majors cm JOIN majors m ON m.id = cm.major_id
     WHERE cm.course_id IN (${courseIds.map(() => '?').join(', ')})
     ORDER BY m.title`,
    courseIds
  );
  const result = new Map();
  rows.forEach((row) => {
    if (!result.has(String(row.course_id))) result.set(String(row.course_id), []);
    result.get(String(row.course_id)).push({
      id: String(row.id), code: row.code, title: row.title
    });
  });
  return result;
}

async function courseQuestionHasOpenSurvey(question) {
  const assignments = await models.TeachingAssignment.find({
    course_id: question.course_id
  }).distinct('_id');
  return Boolean(await models.SurveyPeriod.exists(activeSurveyFilter({
    assignment_id: { $in: assignments }
  })));
}

async function questionSetQuestions(questionSetId, connection = pool) {
  const [rows] = await connection.execute(
    `SELECT qb.id, qb.text, qb.description, qb.category, qb.target_type,
            qb.question_type, qb.is_required, qb.is_active, qsq.position
     FROM question_set_questions qsq
     JOIN question_bank qb ON qb.id = qsq.bank_question_id
     WHERE qsq.question_set_id = ?
     ORDER BY qsq.position`,
    [questionSetId]
  );
  return rows;
}

function questionSetQuestionDocuments(questions) {
  return questions.map((question) => ({
    ...question,
    _id: String(question.id),
    is_required: Boolean(question.is_required),
    is_active: Boolean(question.is_active),
    position: Number(question.position)
  }));
}

function isCompleteQuestionSet(questions) {
  return questions.length === 20 && questions.every((question) => question.is_active) &&
    questions.filter((question) => question.target_type === 'core').length === 15 &&
    questions.filter((question) => question.target_type === 'core' &&
      question.question_type === 'likert' && question.is_required).length === 10 &&
    questions.filter((question) => question.target_type === 'core' &&
      question.question_type === 'likert' && !question.is_required).length === 5 &&
    questions.filter((question) => question.target_type === 'course' &&
      question.question_type === 'text' && !question.is_required).length === 3 &&
    questions.filter((question) => question.target_type === 'lecturer' &&
      question.question_type === 'text' && !question.is_required).length === 2;
}

async function defaultQuestionSetId(connection = pool) {
  const [rows] = await connection.execute(
    'SELECT id FROM question_sets WHERE code = ? AND is_active = TRUE',
    ['software-development']
  );
  if (!rows.length) {
    const error = new Error('Chưa có bộ câu hỏi mặc định. Hãy áp dụng migration danh mục bộ câu hỏi.');
    error.status = 400;
    throw error;
  }
  return rows[0].id;
}

async function setCourseQuestionSet(courseId, questionSetId, connection = pool) {
  const [sets] = await connection.execute(
    'SELECT id FROM question_sets WHERE id = ? AND is_active = TRUE',
    [questionSetId]
  );
  if (!sets.length) {
    const error = new Error('Bộ câu hỏi được chọn không tồn tại hoặc đã bị ẩn.');
    error.status = 400;
    throw error;
  }
  const questions = await questionSetQuestions(questionSetId, connection);
  if (!isCompleteQuestionSet(questions)) {
    const error = new Error('Bộ câu hỏi phải có 10 câu lõi bắt buộc, 5 câu lõi không bắt buộc, 3 câu văn bản về học phần và 2 câu văn bản về giảng viên.');
    error.status = 400;
    throw error;
  }
  await connection.execute('DELETE FROM course_questions WHERE course_id = ?', [courseId]);
  await connection.execute('DELETE FROM course_question_sets WHERE course_id = ?', [courseId]);
  await connection.execute(
    'INSERT INTO course_question_sets (course_id, question_set_id) VALUES (?, ?)',
    [courseId, questionSetId]
  );
  await connection.query(
    `INSERT INTO course_questions
       (id, course_id, bank_question_id, position, target_type, text, description, category,
        question_type, is_required, is_active)
     VALUES ?`,
    [questions.map((question) => [
      randomBytes(12).toString('hex'), courseId, question.id, question.position,
      question.target_type, question.text, question.description || '', question.category,
      question.question_type, question.is_required, question.is_active
    ])]
  );
}

async function courseQuestionSetMap(courseIds) {
  if (!courseIds.length) return new Map();
  const [rows] = await pool.execute(
    `SELECT course_id, question_set_id, title
     FROM course_question_sets
     JOIN question_sets ON question_sets.id = course_question_sets.question_set_id
     WHERE course_id IN (${courseIds.map(() => '?').join(', ')})`,
    courseIds
  );
  return new Map(rows.map((row) => [String(row.course_id), {
    id: String(row.question_set_id),
    title: row.title
  }]));
}

async function ensureContinuousSurveyPeriod(assignment) {
  const filter = { continuous_assignment_id: assignment._id };
  let period = await models.SurveyPeriod.findOne(filter);
  if (period) return period;
  try {
    return await models.SurveyPeriod.create({
      assignment_id: assignment._id,
      continuous_assignment_id: assignment._id,
      title: 'Đánh giá liên tục',
      description: 'Khảo sát tự động mở cho sinh viên thuộc lớp đã ghi danh.',
      starts_at: new Date(),
      ends_at: continuousSurveyEnd,
      status: 'open',
      questions: []
    });
  } catch (error) {
    if (error.status === 409) return res.status(409).json({ error: error.message });
    if (error.status) return badRequest(res, error.message);
    if (error.status === 409) return res.status(409).json({ error: error.message });
    if (error.status) return badRequest(res, error.message);
    if (error.status) return badRequest(res, error.message);
    if (!duplicateError(error)) throw error;
    period = await models.SurveyPeriod.findOne(filter);
    if (!period) throw error;
    return period;
  }
}

function lecturerQuestionFilter(period, assignment) {
  const filter = {
    lecturer_id: assignment.lecturer_id?._id || assignment.lecturer_id,
    assignment_id: assignment._id,
    is_active: true
  };
  if (!period.continuous_assignment_id) {
    filter.$or = [
      { survey_id: period._id },
      { survey_id: null, createdAt: { $lte: period.starts_at } },
      { survey_id: { $exists: false }, createdAt: { $lte: period.starts_at } }
    ];
  }
  return filter;
}

function activeSurveyFilter(filters = {}, now = new Date()) {
  return {
    ...filters,
    status: { $ne: 'closed' },
    starts_at: { $lte: now },
    ends_at: { $gte: now }
  };
}

async function findStudentMajor(department) {
  const value = String(department || '').trim();
  if (!value) return null;
  const [rows] = await pool.execute(
    `SELECT id, code, title FROM majors
     WHERE is_active = TRUE
       AND (LOWER(TRIM(title)) = LOWER(TRIM(?))
            OR LOWER(TRIM(COALESCE(code, ''))) = LOWER(TRIM(?)))
     ORDER BY (LOWER(TRIM(title)) = LOWER(TRIM(?))) DESC
     LIMIT 1`,
    [value, value, value]
  );
  return rows[0] || null;
}

async function studentCanAccessCourse(department, courseId) {
  const major = await findStudentMajor(department);
  if (!major) return false;
  const [rows] = await pool.execute(
    `SELECT 1 FROM course_majors
     JOIN majors ON majors.id = course_majors.major_id
     WHERE course_majors.course_id = ? AND majors.id = ? AND majors.is_active = TRUE
     LIMIT 1`,
    [courseId, major.id]
  );
  return rows.length > 0;
}

async function buildStudentMajorCatalog(userId) {
  const student = await models.User.findOne({ _id: userId, role: 'student' })
    .select('department').lean();
  if (!student) {
    const error = new Error('Không tìm thấy tài khoản sinh viên.');
    error.status = 404;
    throw error;
  }
  const major = await findStudentMajor(student.department);
  if (!major) return { major: null, courses: [], surveys: [] };

  const [courseRows] = await pool.execute(
    `SELECT courses.id, courses.code, courses.title
     FROM courses
     JOIN course_majors ON course_majors.course_id = courses.id
     WHERE course_majors.major_id = ?
     ORDER BY courses.code, courses.title`,
    [major.id]
  );
  const courseIds = courseRows.map((course) => String(course.id));
  const courses = new Map(courseRows.map((course) => [String(course.id), {
    id: String(course.id),
    code: course.code,
    title: course.title,
    surveys: []
  }]));
  if (!courseIds.length) {
    return {
      major: { id: String(major.id), code: major.code, title: major.title },
      courses: [],
      surveys: []
    };
  }

  const assignments = await models.TeachingAssignment.find({ course_id: { $in: courseIds } })
    .populate('lecturer_id', 'full_name')
    .populate('class_id', 'name')
    .lean();
  const assignmentIds = assignments.map((assignment) => assignment._id);
  const assignmentById = new Map(assignments.map((assignment) =>
    [String(assignment._id), assignment]));
  const periods = await models.SurveyPeriod.find({ assignment_id: { $in: assignmentIds } })
    .sort({ starts_at: -1 }).lean();
  const policy = await getEvaluationPolicy();
  const scopeKeys = periods.map((period) => {
    const assignment = assignmentById.get(String(period.assignment_id));
    return assignment ? submissionScopeKey(policy, period, assignment) : '';
  }).filter(Boolean);
  const [records, legacy] = await Promise.all([
    scopeKeys.length
      ? models.SubmissionRecord.find({ scope_key: { $in: scopeKeys }, student_id: userId })
        .select('scope_key attempts survey_id').lean()
      : [],
    policy.scope === 'survey'
      ? periods.length
        ? models.SubmissionEligibility.find({
          survey_id: { $in: periods.map((period) => period._id) }, student_id: userId
        }).select('survey_id').lean()
        : []
      : assignmentIds.length
        ? models.SubmissionEligibility.find({
          assignment_id: { $in: assignmentIds }, student_id: userId
        }).select('survey_id assignment_id academic_year semester').lean()
        : []
  ]);
  const recordsByScope = new Map(records.map((record) => [record.scope_key, record]));
  const now = new Date();
  const surveys = periods.flatMap((period) => {
    const assignment = assignmentById.get(String(period.assignment_id));
    const courseId = String(assignment?.course_id?._id || assignment?.course_id || '');
    const course = courses.get(courseId);
    if (!assignment || !course) return [];
    const scopeKey = submissionScopeKey(policy, period, assignment);
    const record = recordsByScope.get(scopeKey);
    const legacySubmission = legacy.some((entry) => policy.scope === 'survey'
      ? String(entry.survey_id) === String(period._id)
      : String(entry.assignment_id) === String(assignment._id) &&
        entry.academic_year === assignment.academic_year &&
        entry.semester === assignment.semester);
    const attemptsUsed = record?.attempts || (legacySubmission ? 1 : 0);
    const attemptsRemaining = Math.max(0, policy.max_submissions - attemptsUsed);
    const isOpen = isSurveyOpen(period, now);
    const reviewAvailable = isSurveyReviewAvailable(period, now);
    const survey = {
      id: String(period._id),
      assignment_id: String(assignment._id),
      course_id: courseId,
      title: period.title,
      status: period.status,
      is_open: isOpen,
      starts_at: period.starts_at,
      ends_at: period.ends_at,
      review_available: reviewAvailable,
      continuous: Boolean(period.continuous_assignment_id),
      lecturer_name: assignment.lecturer_id?.full_name || '',
      class_name: assignment.class_id?.name || '',
      academic_year: assignment.academic_year,
      semester: assignment.semester,
      submitted: Boolean(record && String(record.survey_id) === String(period._id)) || legacySubmission,
      attemptsUsed,
      attemptsRemaining,
      maxSubmissions: policy.max_submissions,
      can_submit: isOpen && attemptsRemaining > 0 &&
        (!attemptsUsed || policy.allow_revisions)
    };
    course.surveys.push(survey);
    return [survey];
  });

  const coursesWithoutSurveys = [...courses.values()].filter((course) => !course.surveys.length);
  if (coursesWithoutSurveys.length) {
    const previewCourseIds = coursesWithoutSurveys.map((course) => course.id);
    const [sharedQuestions, courseQuestions] = await Promise.all([
      models.SurveyQuestion.find(activeQuestionFilter(student.department))
        .sort({ createdAt: 1, _id: 1 }).lean(),
      models.CourseQuestion.find({
        course_id: { $in: previewCourseIds },
        is_active: true
      }).sort({ position: 1, _id: 1 }).lean()
    ]);
    const sharedPreview = sharedQuestions.map((question) => ({
      id: String(question._id),
      text: question.text,
      question_type: question.question_type || 'likert',
      required: (question.question_type || 'likert') === 'likert',
      target_type: 'shared'
    }));
    const courseQuestionsByCourse = new Map();
    for (const question of courseQuestions) {
      const courseId = String(question.course_id);
      if (!courseQuestionsByCourse.has(courseId)) courseQuestionsByCourse.set(courseId, []);
      courseQuestionsByCourse.get(courseId).push({
        id: String(question._id),
        text: question.text,
        description: question.description,
        question_type: question.question_type || 'likert',
        required: question.is_required,
        target_type: question.target_type || 'core'
      });
    }
    coursesWithoutSurveys.forEach((course) => {
      course.preview_questions = [
        ...sharedPreview.map((question) => ({ ...question })),
        ...(courseQuestionsByCourse.get(course.id) || [])
      ];
    });
  }

  return {
    major: { id: String(major.id), code: major.code, title: major.title },
    courses: [...courses.values()],
    surveys
  };
}

router.get('/overview', requireRole('admin', 'lecturer'), async (req, res, next) => {
  try {
    if (req.user.role === 'lecturer' && !req.user.lecturerId) {
      return res.status(403).json({ error: 'Tài khoản giảng viên chưa được liên kết hồ sơ giảng viên.' });
    }
    const assignmentFilter = req.user.role === 'lecturer' ? { lecturer_id: asId(req.user.lecturerId) } : {};
    const assignmentIds = await models.TeachingAssignment.find(assignmentFilter).distinct('_id');
    const courseIds = await models.TeachingAssignment.find(assignmentFilter).distinct('course_id');
    const classIds = await models.TeachingAssignment.find(assignmentFilter).distinct('class_id');
    const scope = req.user.role === 'lecturer' ? { assignment_id: { $in: assignmentIds } } : {};
    const [courses, classes, lecturers, students, activeSurveys, responseCount] = await Promise.all([
      req.user.role === 'lecturer' ? courseIds.length : models.Course.countDocuments(),
      req.user.role === 'lecturer' ? classIds.length : models.ClassSection.countDocuments(),
      req.user.role === 'lecturer' ? 1 : models.Lecturer.countDocuments(),
      models.User.countDocuments({ role: 'student', is_active: true }),
      models.SurveyPeriod.countDocuments(activeSurveyFilter(scope)),
      models.Evaluation.countDocuments(scope)
    ]);
    const match = req.user.role === 'lecturer' ? { lecturer_id: asId(req.user.lecturerId) } : {};
    const averageScore = req.user.role === 'lecturer'
      ? await models.averageEvaluationScore(match)
      : null;
    const policy = await getEvaluationPolicy();
    const threshold = policy.min_report_responses;
    const hideLecturerMetrics = req.user.role === 'lecturer' && responseCount < threshold;
    return res.json({
      courses, classes, lecturers, students, activeSurveys,
      responses: hideLecturerMetrics ? null : responseCount,
      averageScore: hideLecturerMetrics || averageScore === null
        ? null
        : Number(averageScore.toFixed(2))
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/catalog', requireRole('student', 'lecturer', 'admin'), async (req, res, next) => {
  const parsed = z.object({
    q: z.string().trim().max(100).optional().default(''),
    majorId: objectIdSchema.optional()
  }).safeParse(req.query);
  if (!parsed.success) return badRequest(res, 'Từ khóa hoặc chuyên ngành không hợp lệ.');
  try {
    const search = `%${parsed.data.q}%`;
    const [rows] = await pool.execute(
      `SELECT c.id, c.code, c.title, c.description,
              m.id AS major_id, m.code AS major_code, m.title AS major_title, m.faculty
       FROM courses c
       LEFT JOIN course_majors cm ON cm.course_id = c.id
       LEFT JOIN majors m ON m.id = cm.major_id AND m.is_active = 1
       WHERE (? = '' OR c.code LIKE ? OR c.title LIKE ? OR m.title LIKE ? OR m.code LIKE ?)
         AND (? = '' OR m.id = ?)
       ORDER BY c.code, c.title
       LIMIT 250`,
      [
        parsed.data.q, search, search, search, search,
        parsed.data.majorId || '', parsed.data.majorId || ''
      ]
    );
    const [majors] = await pool.execute(
      'SELECT id, code, title, faculty FROM majors WHERE is_active = 1 ORDER BY title'
    );
    const courseMap = new Map();
    rows.forEach((row) => {
      const id = String(row.id);
      if (!courseMap.has(id)) {
        courseMap.set(id, {
          id, code: row.code, title: row.title, description: row.description, majors: []
        });
      }
      if (row.major_id) courseMap.get(id).majors.push({
        id: String(row.major_id), code: row.major_code, title: row.major_title, faculty: row.faculty
      });
    });
    return res.json({
      majors: majors.map((major) => ({
        id: String(major.id), code: major.code, title: major.title, faculty: major.faculty
      })),
      courses: [...courseMap.values()]
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/student/catalog', requireRole('student'), async (req, res, next) => {
  try {
    return res.json(await buildStudentMajorCatalog(req.user.id));
  } catch (error) {
    return next(error);
  }
});

router.get('/surveys/available', requireRole('student'), async (req, res, next) => {
  try {
    const catalog = await buildStudentMajorCatalog(req.user.id);
    return res.json({ surveys: catalog.surveys, major: catalog.major });
  } catch (error) {
    return next(error);
  }
});

router.get('/surveys/:id', requireRole('student'), async (req, res, next) => {
  const surveyId = asId(req.params.id);
  if (!surveyId) return badRequest(res, 'Mã khảo sát không hợp lệ.');
  try {
    const period = await models.SurveyPeriod.findById(surveyId).populate({
      path: 'assignment_id',
      populate: [
        { path: 'course_id', select: 'title code' },
        { path: 'lecturer_id', select: 'full_name' },
        { path: 'class_id', select: 'name' }
      ]
    });
    if (!period?.assignment_id) return res.status(404).json({ error: 'Không tìm thấy khảo sát.' });
    const student = await models.User.findOne({ _id: req.user.id, role: 'student' })
      .select('department').lean();
    if (!student) return res.status(404).json({ error: 'Không tìm thấy tài khoản sinh viên.' });
    const courseId = period.assignment_id.course_id?._id || period.assignment_id.course_id;
    if (!await studentCanAccessCourse(student.department, courseId)) {
      return res.status(404).json({ error: 'Không tìm thấy khảo sát thuộc chuyên ngành của bạn.' });
    }
    const now = new Date();
    const isOpen = surveyIsOpen(period, now);
    const reviewAvailable = isSurveyReviewAvailable(period, now);
    const policy = await getEvaluationPolicy();
    const scopeKey = submissionScopeKey(policy, period, period.assignment_id);
    const submissionRecord = await models.SubmissionRecord.findOne({
      scope_key: scopeKey, student_id: req.user.id
    }).select('attempts survey_id');
    const legacyFilter = policy.scope === 'survey'
      ? { survey_id: period._id, student_id: req.user.id }
      : {
          assignment_id: period.assignment_id._id, academic_year: period.assignment_id.academic_year,
          semester: period.assignment_id.semester, student_id: req.user.id
        };
    const legacySubmission = await models.SubmissionEligibility.exists(legacyFilter);
    const attemptsUsed = submissionRecord?.attempts || (legacySubmission ? 1 : 0);
    const sharedQuestions = period.question_set_id
      ? []
      : await models.SurveyQuestion.find(activeQuestionFilter(student.department))
        .sort({ createdAt: 1, _id: 1 }).lean();
    const courseQuestions = period.question_set_id
      ? questionSetQuestionDocuments(await questionSetQuestions(period.question_set_id))
      : await models.CourseQuestion.find({
        course_id: period.assignment_id.course_id._id,
        is_active: true
      }).sort({ position: 1, _id: 1 }).lean();
    const positionById = new Map(period.questions.map((entry) => [String(entry.question_id), entry.position]));
    const standardQuestions = sharedQuestions
      .sort((a, b) => (positionById.get(String(a._id)) || Number.MAX_SAFE_INTEGER) -
        (positionById.get(String(b._id)) || Number.MAX_SAFE_INTEGER))
      .map((question) => ({
        id: String(question._id), text: question.text,
        question_type: question.question_type || 'likert',
        required: (question.question_type || 'likert') === 'likert',
        target_type: 'shared',
        additional: false
      }));
    standardQuestions.push(...courseQuestions.map((question) => ({
      id: String(question._id),
      text: question.text,
      question_type: question.question_type || 'likert',
      description: question.description,
      target_type: question.target_type || 'core',
      required: question.is_required,
      additional: false
    })));
    const additionalQuestions = await models.LecturerQuestion.find(
      lecturerQuestionFilter(period, period.assignment_id)
    ).sort({ createdAt: 1 }).lean();
    const ordered = [
      ...standardQuestions,
      ...additionalQuestions.map((question) => ({
        id: String(question._id),
        text: question.text,
        question_type: question.question_type || 'likert',
        description: question.description,
        target_type: 'lecturer',
        required: true,
        additional: true
      }))
    ];
    if (!ordered.length && isOpen) {
      return res.status(409).json({ error: 'Khảo sát đang mở nhưng chưa có câu hỏi.' });
    }
    const attemptsRemaining = Math.max(0, policy.max_submissions - attemptsUsed);
    const submittedForSurvey = Boolean(submissionRecord &&
      String(submissionRecord.survey_id) === String(period._id)) || legacySubmission;
    let review;
    if (reviewAvailable) {
      const [personalResponse, evaluations] = await Promise.all([
        models.StudentResponseArchive.findOne({
          survey_id: period._id, student_id: req.user.id
        }).select('answers feedback submitted_at').lean(),
        models.Evaluation.find({ survey_id: period._id }).select('answers').lean()
      ]);
      review = {
        personalResponse: personalResponse || null,
        personalResponseUnavailable: submittedForSurvey && !personalResponse,
        results: summarizeSurveyResponses(evaluations, policy.min_report_responses)
      };
    }
    return res.json({
      survey: {
        id: String(period._id), title: period.title, description: period.description,
        course_title: period.assignment_id.course_id.title,
        course_code: period.assignment_id.course_id.code,
        lecturer_name: period.assignment_id.lecturer_id.full_name,
        class_name: period.assignment_id.class_id?.name || '',
        starts_at: period.starts_at,
        ends_at: period.ends_at,
        status: period.status,
        is_open: isOpen,
        review_available: reviewAvailable,
        can_submit: isOpen && attemptsRemaining > 0 &&
          (!attemptsUsed || policy.allow_revisions),
        continuous: Boolean(period.continuous_assignment_id),
        submitted: submittedForSurvey,
        attemptsUsed,
        attemptsRemaining,
        maxSubmissions: policy.max_submissions,
        allowRevisions: policy.allow_revisions
      },
      questions: ordered,
      ...(review ? { review } : {})
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/surveys/:id/submit', requireRole('student'), async (req, res, next) => {
  const surveyId = asId(req.params.id);
  const schema = z.object({
    answers: z.array(z.object({
      questionId: objectIdSchema,
      score: z.coerce.number().int().min(1).max(5).optional(),
      responseText: z.string().trim().min(1).max(10000)
        .refine((text) => text.split(/\s+/).filter(Boolean).length <= 200, 'Câu trả lời không được quá 200 từ.')
        .optional()
    }).refine((answer) => Boolean(answer.score) !== Boolean(answer.responseText), {
      message: 'Mỗi câu hỏi cần có điểm hoặc câu trả lời bằng văn bản.'
    })).max(100),
    feedback: z.string().trim().max(2000).optional().default('')
  });
  const parsed = schema.safeParse(req.body);
  if (!surveyId || !parsed.success) {
    return badRequest(res, 'Dữ liệu đánh giá không hợp lệ (điểm từ 1 đến 5 hoặc câu trả lời tối đa 200 từ).');
  }

  let session;
  let submissionStatus;
  try {
    session = await models.Evaluation.db.startSession();
    await session.withTransaction(async () => {
      const period = await models.SurveyPeriod.findOne({
        ...activeSurveyFilter({ _id: surveyId })
      }).session(session);
      if (!period) {
        const error = new Error('Khảo sát không còn mở.');
        error.status = 404;
        throw error;
      }
      const assignment = await models.TeachingAssignment.findById(period.assignment_id).session(session);
      if (!assignment) {
        const error = new Error('Không tìm thấy phân công giảng dạy.');
        error.status = 404;
        throw error;
      }
      const student = await models.User.findOne({ _id: req.user.id, role: 'student' })
        .select('department').session(session);
      if (!student) {
        const error = new Error('Không tìm thấy tài khoản sinh viên.');
        error.status = 404;
        throw error;
      }
      if (!await studentCanAccessCourse(student.department, assignment.course_id)) {
        const error = new Error('Bạn không thuộc chuyên ngành được áp dụng cho khảo sát.');
        error.status = 403;
        throw error;
      }
      const standardQuestions = period.question_set_id
        ? []
        : await models.SurveyQuestion.find(activeQuestionFilter(student.department))
          .sort({ createdAt: 1, _id: 1 }).session(session).lean();
      const courseQuestions = period.question_set_id
        ? questionSetQuestionDocuments(await questionSetQuestions(
          period.question_set_id,
          session.connection
        ))
        : await models.CourseQuestion.find({
          course_id: assignment.course_id,
          is_active: true
        }).session(session).lean();
      const lecturerQuestions = await models.LecturerQuestion.find(
        lecturerQuestionFilter(period, assignment)
      ).session(session).lean();
      const questionById = new Map([
        ...standardQuestions.map((question) => [String(question._id), question]),
        ...courseQuestions.map((question) => [String(question._id), question]),
        ...lecturerQuestions.map((question) => [String(question._id), question])
      ]);
      const allowedIds = new Set(questionById.keys());
      const questionIds = parsed.data.answers.map((answer) => answer.questionId);
      const requiredIds = new Set([
        ...standardQuestions
          .filter((question) => (question.question_type || 'likert') === 'likert')
          .map((question) => String(question._id)),
        ...courseQuestions
          .filter((question) => question.is_required)
          .map((question) => String(question._id)),
        ...lecturerQuestions.map((question) => String(question._id))
      ]);
      if (new Set(questionIds).size !== questionIds.length ||
          questionIds.some((questionId) => !allowedIds.has(questionId)) ||
          [...requiredIds].some((questionId) => !questionIds.includes(questionId))) {
        const error = new Error('Cần trả lời đầy đủ câu hỏi bắt buộc và không gửi câu hỏi ngoài phiếu.');
        error.status = 400;
        throw error;
      }
      const lecturer = await models.Lecturer.findById(assignment.lecturer_id).session(session);
      if (!lecturer) throw new Error('Không tìm thấy hồ sơ giảng viên.');
      const policy = await getEvaluationPolicy(session);
      const scopeKey = submissionScopeKey(policy, period, assignment);
      let record = await models.SubmissionRecord.findOne({
        scope_key: scopeKey, student_id: req.user.id
      }).session(session);
      const legacyFilter = policy.scope === 'survey'
        ? { survey_id: period._id, student_id: req.user.id }
        : {
            assignment_id: assignment._id, academic_year: assignment.academic_year,
            semester: assignment.semester, student_id: req.user.id
          };
      if (!record && await models.SubmissionEligibility.findOne(legacyFilter).session(session)) {
        const error = new Error('Bạn đã gửi đánh giá cho khảo sát này.');
        error.status = 409;
        throw error;
      }
      if (record && (!policy.allow_revisions || record.attempts >= policy.max_submissions)) {
        const error = new Error('Bạn đã sử dụng hết số lần gửi đánh giá được phép.');
        error.status = 409;
        throw error;
      }
      const answers = parsed.data.answers.map((answer) => {
        const question = questionById.get(answer.questionId);
        if (!question) {
          const error = new Error('Một câu hỏi không còn hợp lệ.');
          error.status = 400;
          throw error;
        }
        const questionType = question.question_type || 'likert';
        if ((questionType === 'likert' && answer.score === undefined) ||
            (questionType === 'text' && answer.responseText === undefined)) {
          const error = new Error(questionType === 'likert'
            ? 'Câu hỏi thang điểm 1–5 cần có điểm trả lời.'
            : 'Câu hỏi nhập liệu chỉ nhận câu trả lời bằng văn bản.');
          error.status = 400;
          throw error;
        }
        return {
          question_id: question._id,
          text: question.text,
          question_type: questionType,
          ...(answer.score !== undefined ? { score: answer.score } : { response_text: answer.responseText })
        };
      });
      let evaluation;
      if (record && String(record.survey_id) === String(period._id)) {
        evaluation = await models.Evaluation.findById(record.evaluation_id).session(session);
        if (!evaluation) throw new Error('Không tìm thấy bản ghi đánh giá cần chỉnh sửa.');
        evaluation.answers = answers;
        evaluation.feedback = parsed.data.feedback;
        evaluation.survey_id = period._id;
        await evaluation.save({ session });
      } else {
        evaluation = await models.Evaluation.create([{
          survey_id: period._id, assignment_id: assignment._id,
          lecturer_id: assignment.lecturer_id, course_id: assignment.course_id,
          department: student.department || '',
          answers, feedback: parsed.data.feedback
        }], { session }).then((docs) => docs[0]);
        if (!record) {
          record = new models.SubmissionRecord({
            scope_key: scopeKey, survey_id: period._id, assignment_id: assignment._id,
            student_id: req.user.id, attempts: 0, evaluation_id: evaluation._id
          });
        }
        record.survey_id = period._id;
        record.assignment_id = assignment._id;
        record.evaluation_id = evaluation._id;
      }
      record.attempts += 1;
      record.submitted_at = new Date();
      await record.save({ session });
      let responseArchive = await models.StudentResponseArchive.findOne({
        survey_id: period._id, student_id: req.user.id
      }).session(session);
      if (!responseArchive) {
        responseArchive = new models.StudentResponseArchive({
          survey_id: period._id,
          student_id: req.user.id
        });
      }
      responseArchive.evaluation_id = evaluation._id;
      responseArchive.answers = answers;
      responseArchive.feedback = parsed.data.feedback;
      responseArchive.submitted_at = record.submitted_at;
      await responseArchive.save({ session });
      submissionStatus = {
        attemptsUsed: record.attempts,
        attemptsRemaining: Math.max(0, policy.max_submissions - record.attempts),
        maxSubmissions: policy.max_submissions
      };
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    return res.status(201).json({
      message: 'Cảm ơn bạn đã gửi đánh giá. Báo cáo tổng hợp không hiển thị danh tính; bản riêng để xem lại chỉ bạn truy cập được.',
      ...submissionStatus
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (duplicateError(error)) return res.status(409).json({ error: 'Bạn đã gửi đánh giá cho khảo sát này.' });
    return next(error);
  } finally {
    await session?.endSession();
  }
});

router.get('/reports/lecturers', requireRole('admin'), async (req, res, next) => {
  try {
    const lecturers = await models.Lecturer.find().sort({ full_name: 1 }).lean();
    return res.json({ lecturers: lecturers.map((lecturer) => ({
      id: String(lecturer._id), full_name: lecturer.full_name, department: lecturer.department
    })) });
  } catch (error) {
    return next(error);
  }
});

router.get('/reports/courses', requireRole('admin', 'lecturer'), async (req, res, next) => {
  try {
    const assignmentFilter = req.user.role === 'lecturer' ? { lecturer_id: req.user.lecturerId } : {};
    const assignments = await models.TeachingAssignment.find(assignmentFilter).distinct('course_id');
    const courses = await models.Course.find({ _id: { $in: assignments } }).sort({ code: 1 }).lean();
    return res.json({ courses: courses.map((course) => ({
      id: String(course._id), code: course.code, title: course.title
    })) });
  } catch (error) {
    return next(error);
  }
});

router.get('/reports', requireRole('admin', 'lecturer'), async (req, res, next) => {
  const query = parseReportQuery(req.query);
  if (!query.success) return badRequest(res, 'Bộ lọc báo cáo không hợp lệ.');
  if (query.data.from && query.data.to && query.data.from > query.data.to) {
    return badRequest(res, 'Ngày bắt đầu phải trước ngày kết thúc.');
  }
  try {
    const includeCourseAverages = !query.data.reportId
      && (req.user.role === 'lecturer' || Boolean(query.data.lecturerId));
    return res.json(await buildReports(query.data, req.user, includeCourseAverages));
  } catch (error) {
    return next(error);
  }
});

router.get('/reports/export.csv', requireRole('admin', 'lecturer'), async (req, res, next) => {
  const query = parseReportQuery(req.query);
  if (!query.success) return badRequest(res, 'Bộ lọc báo cáo không hợp lệ.');
  if (query.data.from && query.data.to && query.data.from > query.data.to) {
    return badRequest(res, 'Ngày bắt đầu phải trước ngày kết thúc.');
  }
  try {
    const result = await buildReports(query.data, req.user);
    const rows = [[
      'Khảo sát', 'Học phần', 'Mã học phần', 'Lớp', 'Giảng viên', 'Chuyên ngành sinh viên', 'Năm học', 'Học kỳ',
      'Ngày khảo sát', 'Số phản hồi', 'Câu hỏi', 'Điểm trung bình',
      'Điểm 1', 'Điểm 2', 'Điểm 3', 'Điểm 4', 'Điểm 5', 'Phản hồi bằng văn bản'
    ]];
    for (const report of result.reports) {
      if (report.suppressed) continue;
      for (const question of report.questions) {
        rows.push([
          report.title, report.course, report.courseCode, report.class, report.lecturer,
          report.studentDepartment, report.academicYear, report.semester,
          formatVietnamDate(report.date), report.responses,
          question.text, question.average ?? '', ...question.distribution,
          question.responses.join(' | ')
        ]);
      }
    }
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="teaching-quality-report.csv"',
      'Cache-Control': 'no-store'
    });
    return res.send(`\uFEFF${toCsv(rows)}`);
  } catch (error) {
    return next(error);
  }
});

router.get('/reports/export.xls', requireRole('admin', 'lecturer'), async (req, res, next) => {
  const query = parseReportQuery(req.query);
  if (!query.success) return badRequest(res, 'Bộ lọc báo cáo không hợp lệ.');
  if (query.data.from && query.data.to && query.data.from > query.data.to) {
    return badRequest(res, 'Ngày bắt đầu phải trước ngày kết thúc.');
  }
  try {
    const result = await buildReports(query.data, req.user);
    const rows = [[
      'Khảo sát', 'Học phần', 'Mã học phần', 'Lớp', 'Giảng viên', 'Chuyên ngành sinh viên',
      'Năm học', 'Học kỳ', 'Ngày khảo sát', 'Số phản hồi', 'Câu hỏi', 'Điểm trung bình',
      'Điểm 1', 'Điểm 2', 'Điểm 3', 'Điểm 4', 'Điểm 5', 'Phản hồi bằng văn bản'
    ]];
    for (const report of result.reports) {
      if (report.suppressed) continue;
      for (const question of report.questions) {
        rows.push([
          report.title, report.course, report.courseCode, report.class, report.lecturer,
          report.studentDepartment, report.academicYear, report.semester,
          formatVietnamDate(report.date), report.responses, question.text, question.average ?? '',
          ...question.distribution, question.responses.join(' | ')
        ]);
      }
    }
    const escapeXml = (value) => String(value)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    const workbookRows = rows.map((row) =>
      `<Row>${row.map((value) => {
        const numeric = typeof value === 'number' && Number.isFinite(value);
        return `<Cell><Data ss:Type="${numeric ? 'Number' : 'String'}">${escapeXml(value ?? '')}</Data></Cell>`;
      }).join('')}</Row>`
    ).join('');
    res.set({
      'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
      'Content-Disposition': 'attachment; filename="teaching-quality-report.xls"',
      'Cache-Control': 'no-store'
    });
    return res.send(`<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>
      <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
        xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
        <Worksheet ss:Name="Evaluations"><Table>${workbookRows}</Table></Worksheet>
      </Workbook>`);
  } catch (error) {
    return next(error);
  }
});

async function getEvaluationPolicy(session) {
  let query = models.EvaluationPolicy.findOne({ key: 'global' });
  if (session) query = query.session(session);
  const policy = await query.lean();
  if (!policy) throw new Error('Evaluation policy has not been initialized.');
  return policy;
}

function parseReportQuery(query) {
  return z.object({
    lecturerId: objectIdSchema.optional(),
    courseId: objectIdSchema.optional(),
    from: z.string().date().optional(),
    to: z.string().date().optional(),
    academicYear: z.string().trim().max(20).optional(),
    semester: z.string().trim().max(30).optional(),
    reportId: z.string().regex(/^[a-f\d]{24}:.{0,200}$/i).optional()
  }).safeParse(query);
}

async function buildReports(query, user, includeCourseAverages = false) {
  if (user.role === 'lecturer' && !user.lecturerId) {
    const error = new Error('Tài khoản giảng viên chưa được liên kết hồ sơ giảng viên.');
    error.status = 403;
    throw error;
  }
  const match = {};
  if (user.role === 'lecturer') match.lecturer_id = asId(user.lecturerId);
  else if (query.lecturerId) match.lecturer_id = asId(query.lecturerId);
  if (query.reportId) match.survey_id = asId(query.reportId.slice(0, 24));
  if (query.courseId) match.course_id = asId(query.courseId);
  if (query.from || query.to) {
    match.createdAt = {};
    if (query.from) match.createdAt.$gte = new Date(`${query.from}T00:00:00.000Z`);
    if (query.to) match.createdAt.$lte = new Date(`${query.to}T23:59:59.999Z`);
  }
  if (query.academicYear || query.semester) {
    const assignmentFilter = user.role === 'lecturer' ? { lecturer_id: asId(user.lecturerId) } : {};
    if (query.academicYear) assignmentFilter.academic_year = query.academicYear;
    if (query.semester) assignmentFilter.semester = query.semester;
    const assignments = await models.TeachingAssignment.find(assignmentFilter).distinct('_id');
    match.assignment_id = { $in: assignments };
  }
  const policy = await getEvaluationPolicy();
  const rows = await models.evaluationReportRows(match);
  const grouped = new Map();
  const questionsByReport = new Map();
  for (const row of rows) {
    const reportKey = `${row.survey_id}:${row.student_department || ''}`;
    let report = grouped.get(reportKey);
    if (!report) {
      report = {
        id: reportKey, title: row.survey_title, date: row.survey_created_at,
        course: row.course_title, courseCode: row.course_code, class: row.class_name,
        academicYear: row.academic_year, semester: row.semester,
        lecturer: row.lecturer_name, department: row.department,
        studentDepartment: row.student_department || 'Chưa ghi nhận chuyên ngành',
        responses: Number(row.responses), questions: []
      };
      grouped.set(reportKey, report);
      questionsByReport.set(reportKey, new Map());
    }
    const questionId = String(row.question_id);
    const questions = questionsByReport.get(reportKey);
    let question = questions.get(questionId);
    if (!question) {
      question = {
        id: questionId, text: row.question_text,
        average: null, distribution: [0, 0, 0, 0, 0], responses: []
      };
      questions.set(questionId, question);
      report.questions.push(question);
    }
    if (Number(row.answer_count) > 0) {
      question.average = Number(Number(row.average).toFixed(2));
      question.distribution = [row.score_1, row.score_2, row.score_3, row.score_4, row.score_5].map(Number);
    }
    if (row.response_text) {
      for (let count = Number(row.response_count); count > 0; count -= 1) {
        question.responses.push(row.response_text);
      }
    }
  }
  const reports = [...grouped.values()].map((report) => {
    const suppressed = user.role === 'lecturer' && report.responses < policy.min_report_responses;
    return {
      ...report,
      responses: suppressed ? null : report.responses,
      suppressed,
      questions: suppressed ? [] : report.questions
    };
  });
  const selectedReports = query.reportId
    ? reports.filter((report) => report.id === query.reportId)
    : reports;
  const courseAverages = includeCourseAverages
    ? await buildCourseAverages(query, user)
    : undefined;
  return {
    reports: selectedReports,
    ...(courseAverages ? { courseAverages } : {}),
    minimumResponses: policy.min_report_responses
  };
}

async function buildCourseAverages(query, user) {
  const selectedAssignmentFilter = {};
  if (user.role === 'lecturer') selectedAssignmentFilter.lecturer_id = asId(user.lecturerId);
  else if (query.lecturerId) selectedAssignmentFilter.lecturer_id = asId(query.lecturerId);
  if (query.courseId) selectedAssignmentFilter.course_id = asId(query.courseId);
  if (query.academicYear) selectedAssignmentFilter.academic_year = query.academicYear;
  if (query.semester) selectedAssignmentFilter.semester = query.semester;
  const courseIds = await models.TeachingAssignment.find(selectedAssignmentFilter).distinct('course_id');
  if (!courseIds.length) return [];

  const assignmentFilter = { course_id: { $in: courseIds } };
  if (user.role === 'lecturer') {
    assignmentFilter.lecturer_id = asId(user.lecturerId);
  } else if (query.lecturerId) {
    assignmentFilter.lecturer_id = asId(query.lecturerId);
  }
  if (query.academicYear) assignmentFilter.academic_year = query.academicYear;
  if (query.semester) assignmentFilter.semester = query.semester;
  const assignmentIds = await models.TeachingAssignment.find(assignmentFilter).distinct('_id');
  if (!assignmentIds.length) return [];

  const evaluationFilter = {
    course_id: { $in: courseIds },
    assignment_id: { $in: assignmentIds }
  };
  if (query.from || query.to) {
    evaluationFilter.createdAt = {};
    if (query.from) evaluationFilter.createdAt.$gte = new Date(`${query.from}T00:00:00.000Z`);
    if (query.to) evaluationFilter.createdAt.$lte = new Date(`${query.to}T23:59:59.999Z`);
  }
  const [rows, responseRows] = await Promise.all([
    models.evaluationCourseAverages(evaluationFilter),
    models.evaluationCourseResponses(evaluationFilter)
  ]);
  const responsesByCohort = new Map();
  for (const row of responseRows) {
    const key = `${row.course_id}:${row.lecturer_id}:${row.student_department}`;
    if (!responsesByCohort.has(key)) responsesByCohort.set(key, []);
    responsesByCohort.get(key).push(Number(Number(row.average).toFixed(2)));
  }
  return rows.map((row) => {
    const responses = Number(row.responses);
    const cohortKey = `${row.course_id}:${row.lecturer_id}:${row.student_department}`;
    return {
      courseId: String(row.course_id),
      courseCode: row.course_code,
      course: row.course_title,
      lecturerId: String(row.lecturer_id),
      lecturer: row.lecturer_name,
      studentDepartment: row.student_department,
      responses,
      ratingCount: Number(row.rating_count),
      average: row.average === null ? null : Number(Number(row.average).toFixed(2)),
      distribution: [row.score_1, row.score_2, row.score_3, row.score_4, row.score_5].map(Number),
      anonymousResponses: (responsesByCohort.get(cohortKey) || []).map((average, index) => ({
        label: `Phiếu ${index + 1}`,
        average
      }))
    };
  });
}

router.get('/admin/policy', requireRole('admin'), async (req, res, next) => {
  try {
    const policy = await getEvaluationPolicy();
    return res.json({ policy });
  } catch (error) {
    return next(error);
  }
});

router.put('/admin/policy', requireRole('admin'), async (req, res, next) => {
  const parsed = evaluationPolicySchema.safeParse(req.body);
  if (!parsed.success) return badRequest(res, parsed.error.issues[0]?.message || 'Chính sách đánh giá không hợp lệ.');
  try {
    const current = await getEvaluationPolicy();
    if (current.scope !== parsed.data.scope) {
      const [newRecords, legacyRecords] = await Promise.all([
        models.SubmissionRecord.countDocuments(),
        models.SubmissionEligibility.countDocuments()
      ]);
      if (newRecords || legacyRecords) {
        return res.status(409).json({ error: 'Không thể đổi phạm vi sau khi đã ghi nhận đánh giá để tránh cho phép gửi trùng.' });
      }
    }
    const policy = await models.EvaluationPolicy.findOneAndUpdate(
      { key: 'global' }, { $set: parsed.data, $setOnInsert: { key: 'global' } },
      { upsert: true, new: true, runValidators: true }
    ).lean();
    return res.json({ policy, message: 'Đã cập nhật chính sách đánh giá.' });
  } catch (error) {
    return next(error);
  }
});

router.post('/admin/majors/sync-tvu', requireRole('admin'), async (req, res, next) => {
  let catalogue;
  try {
    catalogue = await fetchTvuUndergraduateMajors();
  } catch (error) {
    return res.status(error.status || 502).json({ error: error.message });
  }

  try {
    const codedMajors = catalogue.majors.filter((major) => major.code);
    if (codedMajors.length) {
      await pool.query(
        `INSERT INTO majors (id, code, title, faculty, description, is_active)
         VALUES ?
         ON DUPLICATE KEY UPDATE title = VALUES(title), faculty = VALUES(faculty),
           is_active = VALUES(is_active)`,
        [codedMajors.map((major) => [
          randomBytes(12).toString('hex'), major.code, major.title,
          major.faculty, '', major.is_active
        ])]
      );
    }
    for (const major of catalogue.majors.filter((item) => !item.code)) {
      const [existing] = await pool.execute(
        'SELECT id FROM majors WHERE code IS NULL AND title = ? LIMIT 1',
        [major.title]
      );
      if (existing.length) {
        await pool.execute(
          'UPDATE majors SET faculty = ?, is_active = ? WHERE id = ?',
          [major.faculty, major.is_active, existing[0].id]
        );
      } else {
        await pool.execute(
          `INSERT INTO majors (id, code, title, faculty, description, is_active)
           VALUES (?, NULL, ?, ?, '', ?)`,
          [randomBytes(12).toString('hex'), major.title, major.faculty, major.is_active]
        );
      }
    }
    return res.json({
      message: `Đã đồng bộ ${catalogue.majors.length} mục ngành đại học từ TVU; ${catalogue.majors.filter((major) => major.is_active).length} mục đang công khai.`,
      synced: catalogue.majors.length,
      skipped: catalogue.skipped,
      source: TVU_MAJOR_SOURCE_URL,
      sourceModified: catalogue.modified
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/admin/question-sets', requireRole('admin'), async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT question_sets.id, question_sets.code, question_sets.title,
              question_sets.description, question_sets.is_active,
              COUNT(question_set_questions.bank_question_id) AS question_count,
              SUM(question_bank.is_required = TRUE) AS required_count
       FROM question_sets
       LEFT JOIN question_set_questions
         ON question_set_questions.question_set_id = question_sets.id
       LEFT JOIN question_bank
         ON question_bank.id = question_set_questions.bank_question_id
       WHERE question_sets.is_active = TRUE
       GROUP BY question_sets.id
       ORDER BY question_sets.title`
    );
    return res.json({ items: rows.map((row) => ({
      ...row,
      id: String(row.id),
      is_active: Boolean(row.is_active),
      question_count: Number(row.question_count),
      required_count: Number(row.required_count || 0)
    })) });
  } catch (error) {
    return next(error);
  }
});

router.get('/admin/question-sets/:id', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  if (!id || !objectIdSchema.safeParse(id).success) {
    return badRequest(res, 'Mã bộ câu hỏi không hợp lệ.');
  }
  try {
    const [sets] = await pool.execute(
      `SELECT id, code, title, description, is_active
       FROM question_sets WHERE id = ?`,
      [id]
    );
    if (!sets.length) return res.status(404).json({ error: 'Không tìm thấy bộ câu hỏi.' });
    const [questions] = await pool.execute(
      `SELECT qb.id, qb.text, qb.category, qb.target_type, qb.question_type,
              qb.is_required, qsq.position
       FROM question_set_questions qsq
       JOIN question_bank qb ON qb.id = qsq.bank_question_id
       WHERE qsq.question_set_id = ?
       ORDER BY qsq.position`,
      [id]
    );
    return res.json({
      questionSet: { ...sets[0], id: String(sets[0].id), is_active: Boolean(sets[0].is_active) },
      questions: questions.map((question) => ({
        ...question,
        id: String(question.id),
        is_required: Boolean(question.is_required),
        position: Number(question.position)
      }))
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/admin/courses/:courseId/details', requireRole('admin'), async (req, res, next) => {
  const courseId = asId(req.params.courseId);
  if (!courseId || !objectIdSchema.safeParse(courseId).success) {
    return badRequest(res, 'Mã học phần không hợp lệ.');
  }
  try {
    const [courses] = await pool.execute(
      `SELECT courses.id, courses.code, courses.title,
              question_sets.id AS question_set_id,
              question_sets.title AS question_set_title
       FROM courses
       LEFT JOIN course_question_sets ON course_question_sets.course_id = courses.id
       LEFT JOIN question_sets ON question_sets.id = course_question_sets.question_set_id
       WHERE courses.id = ?`,
      [courseId]
    );
    if (!courses.length) return res.status(404).json({ error: 'Không tìm thấy học phần.' });
    const [questions] = await pool.execute(
      `SELECT id, text, category, target_type, question_type, is_required, position
       FROM course_questions
       WHERE course_id = ? AND is_active = TRUE
       ORDER BY position, created_at, id`,
      [courseId]
    );
    const course = courses[0];
    return res.json({
      course: {
        id: String(course.id), code: course.code, title: course.title,
        question_set_id: course.question_set_id ? String(course.question_set_id) : '',
        question_set_title: course.question_set_title || ''
      },
      questions: questions.map((question) => ({
        ...question,
        id: String(question.id),
        is_required: Boolean(question.is_required),
        position: Number(question.position)
      }))
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/admin/:resource', requireRole('admin'), async (req, res, next) => {
  try {
    if (req.params.resource === 'users' || req.params.resource === 'accounts') {
      const users = await models.User.find().sort({ createdAt: -1 }).lean();
      return res.json({ items: users.map((user) => ({
        id: String(user._id), institutional_code: user.institutional_code || '',
        full_name: user.full_name, department: user.department || '', email: user.email,
        role: user.role, lecturer_id: user.lecturer_id ? String(user.lecturer_id) : '',
        is_active: user.role === 'admin' || user.is_active,
        phone_number: user.role !== 'admin' ? user.phone_number : '',
        phone_verified: user.role !== 'admin' && user.phone_verified
      })) });
    }
    if (req.params.resource === 'student-users' || req.params.resource === 'lecturer-users') {
      const role = req.params.resource === 'student-users' ? 'student' : 'lecturer';
      const users = await models.User.find({ role }).sort({ createdAt: -1 }).lean();
      const enrollments = role === 'student' && users.length
        ? await models.Enrollment.find({ student_id: { $in: users.map((user) => user._id) } })
          .populate('class_id', 'code name').lean()
        : [];
      const classByStudent = new Map(enrollments.map((entry) => [
        String(entry.student_id),
        entry.class_id ? {
          class_id: String(entry.class_id._id),
          class_name: `${entry.class_id.code} — ${entry.class_id.name}`
        } : { class_id: '', class_name: '' }
      ]));
      return res.json({ items: users.map((user) => ({
        id: String(user._id), institutional_code: user.institutional_code || '',
        full_name: user.full_name, department: user.department || '',
        email: user.email,
        ...(classByStudent.get(String(user._id)) || { class_id: '', class_name: '' }),
        is_active: user.is_active
      })) });
    }
    if (req.params.resource === 'students') {
      const students = await models.User.find({ role: 'student', is_active: true })
        .select('full_name email institutional_code').sort({ full_name: 1 }).lean();
      return res.json({ items: students.map((student) => ({
        id: String(student._id), institutional_code: student.institutional_code || '',
        full_name: student.full_name, email: student.email
      })) });
    }
    const resource = resources[req.params.resource];
    if (!resource) return res.status(404).json({ error: 'Danh mục quản lý không tồn tại.' });
    if (req.params.resource === 'lecturer-questions') {
      const items = await models.LecturerQuestion.find()
        .populate('lecturer_id', 'full_name')
        .populate({
          path: 'assignment_id',
          populate: [{ path: 'course_id', select: 'title' }, { path: 'class_id', select: 'name' }]
        })
        .sort({ createdAt: -1 }).lean();
      const lecturerCodeById = await lecturerCodes(items.map((item) => item.lecturer_id));
      return res.json({ items: items.map((item) => ({
        id: String(item._id),
        lecturer_code: lecturerCodeById.get(String(item.lecturer_id?._id || '')) || '',
        lecturer_name: item.lecturer_id?.full_name || '',
        course_title: item.assignment_id?.course_id?.title || '',
        class_name: item.assignment_id?.class_id?.name || '',
        text: item.text,
        description: item.description,
        is_required: true,
        is_active: item.is_active
      })) });
    }
    if (req.params.resource === 'courses') {
      const courses = await models.Course.find().populate('lecturer_id', 'full_name')
        .sort({ createdAt: -1 }).lean();
      const majorByCourse = await courseMajorMap(courses.map((course) => String(course._id)));
      const questionSetByCourse = await courseQuestionSetMap(
        courses.map((course) => String(course._id))
      );
      return res.json({ items: courses.map((item) => ({
        ...serialize(item),
        lecturer_id: String(item.lecturer_id?._id || item.lecturer_id || ''),
        lecturer_name: item.lecturer_id?.full_name || '',
        major_ids: (majorByCourse.get(String(item._id)) || []).map((major) => major.id),
        major_names: (majorByCourse.get(String(item._id)) || [])
          .map((major) => `${major.code ? `${major.code} · ` : ''}${major.title}`).join(', '),
        question_set_id: questionSetByCourse.get(String(item._id))?.id || '',
        question_set_title: questionSetByCourse.get(String(item._id))?.title || ''
      })) });
    }
    if (req.params.resource === 'course-questions') {
      const items = await models.CourseQuestion.find()
        .populate('course_id', 'code title')
        .sort({ createdAt: -1 }).lean();
      return res.json({ items: items.map((item) => ({
        ...serialize(item),
        course_id: String(item.course_id?._id || ''),
        course_code: item.course_id?.code || '',
        course_title: item.course_id?.title || ''
      })) });
    }
    if (req.params.resource === 'majors') {
      const items = await resource.model.find().sort({ createdAt: -1 }).lean();
      return res.json({ items: items.map((item) => ({
        ...serialize(item),
        code: item.code || ''
      })) });
    }
    const items = await resource.model.find().sort({ createdAt: -1 }).lean();
    if (req.params.resource === 'lecturers') {
      const lecturerCodeById = await lecturerCodes(items);
      return res.json({ items: items.map((item) => ({
        ...serialize(item),
        lecturer_code: lecturerCodeById.get(String(item._id)) || ''
      })) });
    }
    return res.json({ items: items.map(serialize) });
  } catch (error) {
    return next(error);
  }
});

router.post('/admin/:resource', requireRole('admin'), async (req, res, next) => {
  if (['assignments', 'surveys', 'enrollments'].includes(req.params.resource)) return next();
  let submittedEmail = '';
  let submittedInstitutionalCode = '';
  let submittedRole = '';
  let submittedClassCode = '';
  let submittedCourse = null;
  try {
    if (req.params.resource === 'users' || req.params.resource === 'accounts') {
      const parsed = z.object({
        full_name: nameSchema, department: nameSchema, email: z.string().email().max(255),
        password: managedAccountPasswordSchema,
        role: z.enum(['lecturer', 'student']),
        institutional_code: institutionalCodeSchema,
        class_code: z.string().trim().min(1).max(30).optional().default(''),
        class_name: z.string().trim().max(150).optional().default(''),
        academic_year: z.string().trim().max(20).optional().default('')
      }).strict().safeParse(req.body);
      if (!parsed.success) return badRequest(res, 'Thông tin tài khoản không hợp lệ; mật khẩu phải từ 8 đến 20 ký tự.');
      const email = normalizeEmail(parsed.data.email);
      submittedEmail = email;
      submittedInstitutionalCode = parsed.data.institutional_code;
      submittedRole = parsed.data.role;
      submittedClassCode = parsed.data.class_code;
      if (!isRoleEmailValid(parsed.data.role, email)) {
        return badRequest(res, accountEmailError(parsed.data.role));
      }
      if (parsed.data.role === 'student' && !parsed.data.class_code) {
        return badRequest(res, 'Vui lòng nhập mã lớp cho tài khoản sinh viên.');
      }
      if (parsed.data.role === 'lecturer' &&
          (parsed.data.class_code || parsed.data.class_name || parsed.data.academic_year)) {
        return badRequest(res, 'Chỉ tài khoản sinh viên mới được gán lớp khi cấp tài khoản.');
      }
      const session = await models.User.db.startSession();
      try {
        let outcome;
        await session.withTransaction(async () => {
          if (await models.User.findOne({ email }).session(session)) {
            outcome = { duplicate: true };
            return;
          }
          if (parsed.data.institutional_code && await models.User.findOne({
            role: parsed.data.role,
            institutional_code: parsed.data.institutional_code
          }).session(session)) {
            outcome = { institutionalCodeConflict: true };
            return;
          }
          let section = null;
          let classCreated = false;
          if (parsed.data.role === 'student') {
            await session.connection.execute(
              'SELECT id FROM classes WHERE code = ? FOR UPDATE',
              [parsed.data.class_code]
            );
            section = await models.ClassSection.findOne({
              code: parsed.data.class_code
            }).session(session);
            if (!section && (!parsed.data.class_name || !parsed.data.academic_year)) {
              outcome = { classDetailsRequired: true };
              return;
            }
            if (!section) {
              [section] = await models.ClassSection.create([{
                code: parsed.data.class_code,
                name: parsed.data.class_name,
                academic_year: parsed.data.academic_year
              }], { session });
              classCreated = true;
            }
          }
          let lecturer = null;
          if (parsed.data.role === 'lecturer') {
            lecturer = await models.Lecturer.findOne({ email }).session(session);
            if (!lecturer) {
              [lecturer] = await models.Lecturer.create([{
                full_name: parsed.data.full_name,
                department: parsed.data.department,
                email
              }], { session });
            } else {
              lecturer.full_name = parsed.data.full_name;
              lecturer.department = parsed.data.department;
              await lecturer.save({ session });
            }
            const linkedUser = await models.User.findOne({ lecturer_id: lecturer._id }).session(session);
            if (linkedUser) {
              outcome = { profileConflict: true };
              return;
            }
          }
          const [user] = await models.User.create([{
            full_name: parsed.data.full_name,
            department: parsed.data.department,
            email,
            institutional_code: parsed.data.institutional_code || null,
            password_hash: await bcrypt.hash(parsed.data.password, 12),
            role: parsed.data.role,
            lecturer_id: lecturer?._id || null
          }], { session });
          if (section) {
            await models.Enrollment.create([{
              student_id: user._id,
              class_id: section._id
            }], { session });
          }
          outcome = { user };
          outcome.classCreated = classCreated;
        });
        if (outcome?.duplicate) {
          return res.status(409).json({ error: 'Tài khoản đã có trên hệ thống' });
        }
        if (outcome?.institutionalCodeConflict) {
          return res.status(409).json({ error: 'Mã số này đã được dùng cho vai trò đã chọn.' });
        }
        if (outcome?.classDetailsRequired) {
          return badRequest(res, 'Mã lớp chưa tồn tại. Hãy nhập tên lớp và năm học để tự tạo lớp.');
        }
        if (outcome?.profileConflict) {
          return res.status(409).json({ error: 'Hồ sơ giảng viên đã liên kết với một tài khoản khác.' });
        }
        return res.status(201).json({
          id: String(outcome.user._id),
          message: outcome.classCreated
            ? 'Cấp tài khoản thành công; đã tạo lớp và ghi danh sinh viên.'
            : 'Cấp tài khoản thành công.'
        });
      } finally {
        await session.endSession();
      }
    }
    const resource = resources[req.params.resource];
    if (!resource) return res.status(404).json({ error: 'Danh mục quản lý không tồn tại.' });
    if (req.params.resource === 'course-questions') {
      return res.status(409).json({ error: 'Hãy chọn hoặc đổi bộ câu hỏi trong phần chi tiết học phần.' });
    }
    if (req.params.resource === 'courses') {
      const parsed = z.object({
        code: z.string().trim().min(1).max(30),
        title: nameSchema,
        description: z.string().trim().max(2000).optional().default(''),
        survey_starts_at: z.string().datetime().nullable().optional().default(null),
        survey_ends_at: z.string().datetime().nullable().optional().default(null),
        lecturer_id: objectIdSchema.nullable().optional(),
        major_ids: z.array(objectIdSchema).max(1).optional().default([]),
        question_set_id: objectIdSchema.optional()
      }).strict().safeParse(req.body);
      if (!parsed.success || !isValidCourseSurveySchedule(parsed.data)) {
        return badRequest(res, 'Vui lòng nhập mã, tên học phần hợp lệ và nhập đủ thời gian bắt đầu/kết thúc theo thứ tự.');
      }
      submittedCourse = parsed.data;
      if (parsed.data.lecturer_id &&
          !await models.Lecturer.exists({ _id: parsed.data.lecturer_id })) {
        return badRequest(res, 'Giảng viên được chọn không tồn tại.');
      }
      const session = await models.Course.db.startSession();
      let course;
      try {
        await session.withTransaction(async () => {
          const {
            major_ids: majorIds,
            question_set_id: questionSetId,
            ...courseFields
          } = parsed.data;
          if (courseFields.survey_starts_at) {
            courseFields.survey_starts_at = new Date(courseFields.survey_starts_at);
            courseFields.survey_ends_at = new Date(courseFields.survey_ends_at);
          } else if (courseFields.survey_starts_at === null || courseFields.survey_ends_at === null) {
            courseFields.survey_starts_at = null;
            courseFields.survey_ends_at = null;
          }
          [course] = await models.Course.create([{
            ...courseFields,
            lecturer_id: courseFields.lecturer_id || null
          }], { session });
          await setCourseMajors(course._id, majorIds, session.connection);
          await setCourseQuestionSet(
            course._id,
            questionSetId || await defaultQuestionSetId(session.connection),
            session.connection
          );
        });
      } finally {
        await session.endSession();
      }
      return res.status(201).json({ id: String(course._id), message: 'Đã thêm học phần.' });
    }
    const parsed = resourceSchema(req.params.resource, req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    if (req.params.resource === 'questions') {
      if (await models.SurveyPeriod.exists(activeSurveyFilter())) {
        return res.status(409).json({ error: 'Không thể thay đổi câu hỏi dùng chung khi có khảo sát đang mở.' });
      }
      if (parsed.data.is_active === true && await models.SurveyQuestion.countDocuments({ is_active: true }) >= 100) {
        return badRequest(res, 'Không thể có quá 100 câu hỏi chung đang hoạt động.');
      }
    }
    if (req.params.resource === 'course-questions') {
      return res.status(409).json({ error: 'Câu hỏi của học phần được quản lý thông qua bộ câu hỏi đã chọn.' });
    }
    const data = req.params.resource === 'questions'
      ? { ...parsed.data, category: '', is_active: parsed.data.is_active ?? true }
      : parsed.data;
    const item = await resource.model.create(data);
    return res.status(201).json({ id: String(item._id), message: 'Đã thêm dữ liệu.' });
  } catch (error) {
    if (error.code === 11000) {
      if (submittedCourse && await models.Course.exists({
        code: submittedCourse.code,
        lecturer_id: submittedCourse.lecturer_id
      })) {
        return res.status(409).json({ error: 'Mã học phần này đã được dùng cho giảng viên đã chọn.' });
      }
      if (submittedRole && submittedInstitutionalCode && await models.User.exists({
        role: submittedRole, institutional_code: submittedInstitutionalCode
      })) {
        return res.status(409).json({ error: 'Mã số này đã được dùng cho vai trò đã chọn.' });
      }
      if (submittedEmail && await models.User.exists({ email: submittedEmail })) {
        return res.status(409).json({ error: 'Tài khoản đã có trên hệ thống' });
      }
      if (submittedEmail && await models.Lecturer.exists({ email: submittedEmail })) {
        return res.status(409).json({ error: 'Email này đã được dùng cho một hồ sơ giảng viên khác.' });
      }
      if (submittedClassCode && await models.ClassSection.exists({ code: submittedClassCode })) {
        return res.status(409).json({ error: 'Mã lớp vừa được thêm. Vui lòng gửi lại yêu cầu để ghi danh sinh viên.' });
      }
    }
    return next(error);
  }
});

router.put('/admin/student-users/:id', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  const updatesClass = Object.prototype.hasOwnProperty.call(req.body, 'class_id');
  const parsed = z.object({
    institutional_code: institutionalCodeSchema,
    full_name: nameSchema,
    department: z.string().trim().max(150),
    email: z.string().email().max(255),
    class_id: z.union([objectIdSchema, z.literal('')]).optional()
  }).strict().safeParse(req.body);
  if (!id || !parsed.success) return badRequest(res, 'Thông tin sinh viên không hợp lệ.');
  const email = normalizeEmail(parsed.data.email);
  if (!isRoleEmailValid('student', email)) {
    return badRequest(res, accountEmailError('student'));
  }
  let session;
  try {
    session = await models.User.db.startSession();
    let outcome;
    await session.withTransaction(async () => {
      const [lockedStudents] = await session.connection.execute(
        'SELECT id FROM users WHERE id = ? AND role = ? FOR UPDATE',
        [id, 'student']
      );
      if (!lockedStudents.length) {
        outcome = { status: 404, error: 'Không tìm thấy sinh viên.' };
        return;
      }
      const existing = await models.User.findOne({ _id: id, role: 'student' }).session(session);
      if (!existing) {
        outcome = { status: 404, error: 'Không tìm thấy sinh viên.' };
        return;
      }
      const duplicateCode = parsed.data.institutional_code ? await models.User.findOne({
        role: 'student', institutional_code: parsed.data.institutional_code
      }).session(session) : null;
      if (duplicateCode && String(duplicateCode._id) !== id) {
        outcome = { status: 409, error: 'Mã số sinh viên đã được sử dụng.' };
        return;
      }
      const duplicate = await models.User.findOne({ email }).session(session);
      if (duplicate && String(duplicate._id) !== id) {
        outcome = { status: 409, error: 'Tài khoản đã có trên hệ thống' };
        return;
      }
      if (updatesClass && parsed.data.class_id) {
        const section = await models.ClassSection.findById(parsed.data.class_id).session(session);
        if (!section) {
          outcome = { status: 400, error: 'Lớp học không tồn tại.' };
          return;
        }
      }
      const { class_id: classId, ...studentFields } = parsed.data;
      const result = await models.User.updateOne(
        { _id: id, role: 'student' },
        { $set: { ...studentFields, institutional_code: studentFields.institutional_code || null, email } },
        { session }
      );
      if (!result.matchedCount) {
        outcome = { status: 404, error: 'Không tìm thấy sinh viên.' };
        return;
      }
      if (updatesClass) {
        const currentEnrollment = await models.Enrollment.findOne({ student_id: id }).session(session);
        if (currentEnrollment && String(currentEnrollment.class_id) !== classId) {
          await models.Enrollment.deleteMany({ student_id: id }, { session });
        }
        if (classId && (!currentEnrollment || String(currentEnrollment.class_id) !== classId)) {
          await models.Enrollment.create([{
            student_id: id,
            class_id: classId
          }], { session });
        }
      }
      outcome = { message: 'Đã cập nhật thông tin sinh viên.' };
    });
    return outcome?.error
      ? res.status(outcome.status).json({ error: outcome.error })
      : res.json({ message: outcome.message });
  } catch (error) {
    if (error.code === 11000) {
      const duplicateCode = await models.User.findOne({
        role: 'student', institutional_code: parsed.data.institutional_code
      });
      if (duplicateCode && String(duplicateCode._id) !== id) {
        return res.status(409).json({ error: 'Mã số sinh viên đã được sử dụng.' });
      }
      const duplicate = await models.User.findOne({ email });
      if (duplicate && String(duplicate._id) !== id) {
        return res.status(409).json({ error: 'Tài khoản đã có trên hệ thống' });
      }
    }
    return next(error);
  } finally {
    if (session) await session.endSession();
  }
});

router.put('/admin/lecturer-users/:id', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  const parsed = z.object({
    institutional_code: institutionalCodeSchema,
    full_name: nameSchema,
    department: z.string().trim().min(1).max(150),
    email: z.string().email().max(255)
  }).strict().safeParse(req.body);
  if (!id || !parsed.success) return badRequest(res, 'Thông tin giảng viên không hợp lệ.');
  const email = normalizeEmail(parsed.data.email);
  if (!isRoleEmailValid('lecturer', email)) {
    return badRequest(res, accountEmailError('lecturer'));
  }
  let session;
  try {
    session = await models.User.db.startSession();
    let outcome;
    await session.withTransaction(async () => {
      const user = await models.User.findOne({ _id: id, role: 'lecturer' }).session(session);
      if (!user) {
        outcome = { status: 404, error: 'Không tìm thấy giảng viên.' };
        return;
      }
      const duplicate = await models.User.findOne({ email }).session(session);
      if (duplicate && String(duplicate._id) !== id) {
        outcome = { status: 409, error: 'Tài khoản đã có trên hệ thống' };
        return;
      }
      const duplicateCode = parsed.data.institutional_code ? await models.User.findOne({
        role: 'lecturer', institutional_code: parsed.data.institutional_code
      }).session(session) : null;
      if (duplicateCode && String(duplicateCode._id) !== id) {
        outcome = { status: 409, error: 'Mã số giảng viên đã được sử dụng.' };
        return;
      }
      if (user.lecturer_id) {
        const profile = await models.Lecturer.findById(user.lecturer_id).session(session);
        if (!profile) {
          outcome = { status: 409, error: 'Hồ sơ giảng viên chưa được liên kết hợp lệ.' };
          return;
        }
        const duplicateProfile = await models.Lecturer.findOne({ email }).session(session);
        if (duplicateProfile && String(duplicateProfile._id) !== String(profile._id)) {
          outcome = { status: 409, error: 'Email này đã được dùng cho một hồ sơ giảng viên khác.' };
          return;
        }
        profile.full_name = parsed.data.full_name;
        profile.department = parsed.data.department;
        profile.email = email;
        await profile.save({ session });
      } else {
        const profile = await models.Lecturer.findOne({ email }).session(session);
        if (profile) {
          outcome = { status: 409, error: 'Hồ sơ giảng viên này đã được liên kết với một tài khoản khác.' };
          return;
        }
        const [createdProfile] = await models.Lecturer.create([{
          full_name: parsed.data.full_name,
          department: parsed.data.department,
          email
        }], { session });
        user.lecturer_id = createdProfile._id;
      }
      const result = await models.User.updateOne(
        { _id: id, role: 'lecturer' },
        { $set: { ...parsed.data, email, lecturer_id: user.lecturer_id } },
        { session }
      );
      outcome = result.matchedCount
        ? { message: 'Đã cập nhật thông tin giảng viên.' }
        : { status: 404, error: 'Không tìm thấy giảng viên.' };
    });
    return outcome.error
      ? res.status(outcome.status).json({ error: outcome.error })
      : res.json({ message: outcome.message });
  } catch (error) {
    if (error.code === 11000) {
      const duplicateCode = await models.User.findOne({
        role: 'lecturer', institutional_code: parsed.data.institutional_code
      });
      if (duplicateCode && String(duplicateCode._id) !== id) {
        return res.status(409).json({ error: 'Mã số giảng viên đã được sử dụng.' });
      }
      return res.status(409).json({ error: 'Tài khoản hoặc hồ sơ giảng viên đã tồn tại.' });
    }
    return next(error);
  } finally {
    if (session) await session.endSession();
  }
});

router.put('/admin/users/:id/status', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  const parsed = z.object({ is_active: z.coerce.boolean() }).safeParse(req.body);
  if (!id || !parsed.success) return badRequest(res, 'Trạng thái tài khoản không hợp lệ.');
  if (String(req.user.id) === String(id)) return badRequest(res, 'Không thể thay đổi trạng thái tài khoản đang đăng nhập.');
  try {
    const result = await models.User.updateOne({
      _id: id, role: { $in: ['student', 'lecturer'] }
    }, { $set: { is_active: parsed.data.is_active } });
    if (!result.matchedCount && await models.User.exists({ _id: id, role: 'admin' })) {
      return res.status(403).json({ error: 'Tài khoản admin là tài khoản cố định, không thể khóa hoặc mở từ đây.' });
    }
    return result.matchedCount ? res.json({ message: 'Đã cập nhật trạng thái tài khoản.' }) : res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
  } catch (error) {
    return next(error);
  }
});

router.put('/admin/users/:id/phone-verification', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  const parsed = z.object({ phone_verified: z.boolean() }).strict().safeParse(req.body);
  if (!id || !parsed.success) return badRequest(res, 'Trạng thái xác minh số điện thoại không hợp lệ.');
  try {
    const user = await models.User.findOne({
      _id: id,
      role: { $in: ['student', 'lecturer'] },
      is_active: true
    });
    if (!user) return res.status(404).json({ error: 'Không tìm thấy tài khoản đang hoạt động.' });
    if (parsed.data.phone_verified && !user.phone_number) {
      return badRequest(res, 'Người dùng cần tự thêm số điện thoại trong hồ sơ trước khi xác minh.');
    }
    const result = await models.User.updateOne(
      {
        _id: id,
        role: { $in: ['student', 'lecturer'] },
        is_active: true,
        phone_number: user.phone_number
      },
      { $set: { phone_verified: parsed.data.phone_verified } }
    );
    if (!result.matchedCount) {
      return res.status(409).json({ error: 'Số điện thoại đã thay đổi. Hãy tải lại danh sách trước khi xác minh.' });
    }
    return res.json({
      message: parsed.data.phone_verified
        ? 'Đã xác minh số điện thoại.'
        : 'Đã bỏ xác minh số điện thoại.'
    });
  } catch (error) {
    return next(error);
  }
});

router.put('/admin/users/:id', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  const parsed = z.object({
    full_name: nameSchema, department: nameSchema, email: z.string().email().max(255),
    password: managedAccountPasswordSchema.optional().or(z.literal('')),
    institutional_code: institutionalCodeSchema,
    role: z.enum(['lecturer', 'student'])
  }).strict().safeParse(req.body);
  if (!id || !parsed.success) return badRequest(res, 'Thông tin tài khoản không hợp lệ.');
  const email = normalizeEmail(parsed.data.email);
  if (!isRoleEmailValid(parsed.data.role, email)) {
    return badRequest(res, accountEmailError(parsed.data.role));
  }
  if (String(req.user.id) === String(id)) return badRequest(res, 'Không thể thay đổi tài khoản đang đăng nhập.');
  let session;
  try {
    session = await models.User.db.startSession();
    let outcome;
    await session.withTransaction(async () => {
      const existing = await models.User.findById(id).session(session);
      if (!existing) {
        outcome = { status: 404, error: 'Không tìm thấy tài khoản.' };
        return;
      }
      if (existing.role === 'admin') {
        outcome = { status: 403, error: 'Tài khoản admin là tài khoản cố định, không thể chỉnh sửa từ đây.' };
        return;
      }
      if (await models.User.findOne({ email }).session(session).then((user) => user && String(user._id) !== id)) {
        outcome = { status: 409, error: 'Tài khoản đã có trên hệ thống' };
        return;
      }
      const duplicateCode = parsed.data.institutional_code ? await models.User.findOne({
        role: parsed.data.role,
        institutional_code: parsed.data.institutional_code
      }).session(session) : null;
      if (duplicateCode && String(duplicateCode._id) !== id) {
        outcome = { status: 409, error: 'Mã số này đã được dùng cho vai trò đã chọn.' };
        return;
      }

      let lecturerId = null;
      if (parsed.data.role === 'lecturer') {
        let lecturer = existing.role === 'lecturer' && existing.lecturer_id
          ? await models.Lecturer.findById(existing.lecturer_id).session(session)
          : null;
        if (lecturer) {
          const emailProfile = await models.Lecturer.findOne({ email }).session(session);
          if (emailProfile && String(emailProfile._id) !== String(lecturer._id)) {
            outcome = { status: 409, error: 'Email này đã được dùng cho một hồ sơ giảng viên khác.' };
            return;
          }
        } else {
          lecturer = await models.Lecturer.findOne({ email }).session(session);
          if (!lecturer) {
            [lecturer] = await models.Lecturer.create([{
              full_name: parsed.data.full_name,
              department: parsed.data.department,
              email
            }], { session });
          }
          const linkedUser = await models.User.findOne({ lecturer_id: lecturer._id }).session(session);
          if (linkedUser && String(linkedUser._id) !== id) {
            outcome = { status: 409, error: 'Hồ sơ giảng viên này đã liên kết với tài khoản khác.' };
            return;
          }
        }
        lecturer.full_name = parsed.data.full_name;
        lecturer.department = parsed.data.department;
        lecturer.email = email;
        await lecturer.save({ session });
        lecturerId = lecturer._id;
      }

      const update = {
        full_name: parsed.data.full_name,
        department: parsed.data.department,
        email,
        institutional_code: parsed.data.institutional_code || null,
        role: parsed.data.role,
        lecturer_id: lecturerId
      };
      const updateOperation = { $set: update };
      if (parsed.data.password) {
        update.password_hash = await bcrypt.hash(parsed.data.password, 12);
        updateOperation.$inc = { auth_version: 1 };
      }
      const result = await models.User.updateOne(
        { _id: id, role: { $in: ['student', 'lecturer'] } },
        updateOperation,
        { runValidators: true, session }
      );
      outcome = result.matchedCount
        ? { message: 'Đã cập nhật tài khoản.' }
        : { status: 404, error: 'Không tìm thấy tài khoản.' };
    });
    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error });
    return res.json({ message: outcome.message });
  } catch (error) {
    if (error.code === 11000) {
      const existingAccount = await models.User.findOne({ email });
      if (existingAccount && String(existingAccount._id) !== id) {
        return res.status(409).json({ error: 'Tài khoản đã có trên hệ thống' });
      }
      const duplicateCode = await models.User.findOne({
        role: parsed.data.role,
        institutional_code: parsed.data.institutional_code
      });
      if (duplicateCode && String(duplicateCode._id) !== id) {
        return res.status(409).json({ error: 'Mã số này đã được dùng cho vai trò đã chọn.' });
      }
    }
    return next(error);
  } finally {
    if (session) await session.endSession();
  }
});

router.put('/admin/:resource/:id', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  if (!id) return badRequest(res, 'Mã dữ liệu không hợp lệ.');
  try {
    const resource = resources[req.params.resource];
    if (!resource) return res.status(404).json({ error: 'Danh mục quản lý không tồn tại.' });
    const parsed = resourceSchema(req.params.resource, req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    if (req.params.resource === 'course-questions') {
      return res.status(409).json({ error: 'Câu hỏi của học phần được quản lý thông qua bộ câu hỏi đã chọn.' });
    }
    if (req.params.resource === 'courses') {
      if (parsed.data.lecturer_id &&
          !await models.Lecturer.exists({ _id: parsed.data.lecturer_id })) {
        return badRequest(res, 'Giảng viên được chọn không tồn tại.');
      }
      const session = await models.Course.db.startSession();
      let updated = false;
      try {
        await session.withTransaction(async () => {
          const {
            major_ids: majorIds,
            lecturer_id: lecturerId,
            question_set_id: questionSetId,
            ...courseFields
          } = parsed.data;
          const update = { ...courseFields };
          if (update.survey_starts_at && update.survey_ends_at) {
            update.survey_starts_at = new Date(update.survey_starts_at);
            update.survey_ends_at = new Date(update.survey_ends_at);
          } else if (Object.prototype.hasOwnProperty.call(update, 'survey_starts_at') ||
              Object.prototype.hasOwnProperty.call(update, 'survey_ends_at')) {
            update.survey_starts_at = null;
            update.survey_ends_at = null;
          }
          if (lecturerId !== undefined) update.lecturer_id = lecturerId;
          const result = await models.Course.updateOne(
            { _id: id }, { $set: update }, { session, runValidators: true }
          );
          updated = Boolean(result.matchedCount);
          if (updated) {
            await setCourseMajors(id, majorIds, session.connection);
            if (questionSetId) {
              const [currentSet] = await session.connection.execute(
                'SELECT question_set_id FROM course_question_sets WHERE course_id = ?',
                [id]
              );
              if (!currentSet.length || String(currentSet[0].question_set_id) !== questionSetId) {
                if (await courseQuestionHasOpenSurvey({ course_id: id })) {
                  const error = new Error('Không thể đổi bộ câu hỏi khi học phần có khảo sát đang mở.');
                  error.status = 409;
                  throw error;
                }
                await setCourseQuestionSet(id, questionSetId, session.connection);
              }
            }
          }
        });
      } finally {
        await session.endSession();
      }
      return updated
        ? res.json({ message: 'Đã cập nhật dữ liệu.' })
        : res.status(404).json({ error: 'Không tìm thấy dữ liệu.' });
    }
    if (req.params.resource === 'questions' && await models.SurveyPeriod.exists(activeSurveyFilter())) {
      return res.status(409).json({ error: 'Không thể thay đổi câu hỏi dùng chung khi có khảo sát đang mở.' });
    }
    if (req.params.resource === 'questions' && parsed.data.is_active === true) {
      const question = await models.SurveyQuestion.findById(id).select('is_active');
      if (!question) return res.status(404).json({ error: 'Không tìm thấy dữ liệu.' });
      if (!question.is_active && await models.SurveyQuestion.countDocuments({ is_active: true }) >= 100) {
        return badRequest(res, 'Không thể có quá 100 câu hỏi chung đang hoạt động.');
      }
    }
    if (req.params.resource === 'lecturer-questions') {
      const question = await models.LecturerQuestion.findById(id).select('assignment_id survey_id createdAt');
      if (!question) return res.status(404).json({ error: 'Không tìm thấy dữ liệu.' });
      if (await lecturerQuestionHasOpenSurvey(question)) {
        return res.status(409).json({ error: 'Không thể thay đổi câu hỏi khi đợt đánh giá đang mở.' });
      }
    }
    const result = await resource.model.updateOne({ _id: id }, { $set: parsed.data }, { runValidators: true });
    return result.matchedCount ? res.json({ message: 'Đã cập nhật dữ liệu.' }) : res.status(404).json({ error: 'Không tìm thấy dữ liệu.' });
  } catch (error) {
    if (error.code === 11000 && req.params.resource === 'courses') {
      return res.status(409).json({ error: 'Mã học phần này đã được dùng cho giảng viên đã chọn.' });
    }
    return next(error);
  }
});

router.delete('/admin/enrollments/:classId/:studentId', requireRole('admin'), async (req, res, next) => {
  const classId = asId(req.params.classId);
  const studentId = asId(req.params.studentId);
  if (!classId || !studentId) return badRequest(res, 'Mã lớp hoặc sinh viên không hợp lệ.');
  try {
    const result = await models.Enrollment.deleteOne({ class_id: classId, student_id: studentId });
    return result.deletedCount ? res.json({ message: 'Đã gỡ sinh viên khỏi lớp.' }) : res.status(404).json({ error: 'Không tìm thấy ghi danh.' });
  } catch (error) {
    return next(error);
  }
});

router.delete('/admin/surveys/:id', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  if (!id) return badRequest(res, 'Mã khảo sát không hợp lệ.');
  try {
    const period = await models.SurveyPeriod.findById(id).select('_id continuous_assignment_id');
    if (!period) return res.status(404).json({ error: 'Không tìm thấy khảo sát.' });
    if (!period.continuous_assignment_id) {
      return res.status(409).json({ error: 'Chỉ có thể xóa khảo sát đánh giá liên tục.' });
    }
    await models.SubmissionRecord.deleteMany({ survey_id: id });
    await models.SubmissionEligibility.deleteMany({ survey_id: id });
    await models.Evaluation.deleteMany({ survey_id: id });
    await models.LecturerQuestion.deleteMany({ survey_id: id });
    const result = await models.SurveyPeriod.deleteOne({ _id: id });
    return result.deletedCount
      ? res.json({ message: 'Đã xóa khảo sát đánh giá liên tục và dữ liệu liên quan.' })
      : res.status(404).json({ error: 'Không tìm thấy khảo sát.' });
  } catch (error) {
    return next(error);
  }
});

router.delete('/admin/:resource/:id', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  if (!id) return badRequest(res, 'Mã dữ liệu không hợp lệ.');
  try {
    const model = req.params.resource === 'assignments' ? models.TeachingAssignment : resources[req.params.resource]?.model;
    if (!model) return res.status(404).json({ error: 'Danh mục quản lý không tồn tại.' });
    const resource = req.params.resource;
    if (resource === 'course-questions') {
      return res.status(409).json({ error: 'Câu hỏi của học phần được quản lý thông qua bộ câu hỏi đã chọn.' });
    }
    const references = {
      lecturers: [
        models.User.exists({ lecturer_id: id }),
        models.TeachingAssignment.exists({ lecturer_id: id }),
        models.Course.exists({ lecturer_id: id })
      ],
      courses: [models.TeachingAssignment.exists({ course_id: id })],
      classes: [
        models.TeachingAssignment.exists({ class_id: id }),
        models.Enrollment.exists({ class_id: id })
      ],
      questions: [
        models.SurveyPeriod.exists(activeSurveyFilter()),
        models.SurveyPeriod.exists({ 'questions.question_id': id }),
        models.Evaluation.exists({ 'answers.question_id': id })
      ],
      'lecturer-questions': [],
      'course-questions': [],
      assignments: [models.SurveyPeriod.exists({ assignment_id: id })]
    }[resource] || [];
    if (resource === 'majors') {
      const [rows] = await pool.execute(
        'SELECT 1 FROM course_majors WHERE major_id = ? LIMIT 1',
        [id]
      );
      if (rows.length) return res.status(409).json({ error: 'Chuyên ngành đang được liên kết với học phần nên không thể xóa.' });
    }
    if (resource === 'courses') {
      const [rows] = await pool.execute(
        'SELECT 1 FROM course_majors WHERE course_id = ? LIMIT 1',
        [id]
      );
      if (rows.length) return res.status(409).json({ error: 'Hãy gỡ liên kết chuyên ngành trước khi xóa học phần.' });
      if (await models.CourseQuestion.exists({ course_id: id })) {
        return res.status(409).json({ error: 'Hãy xóa bộ câu hỏi của học phần trước khi xóa học phần.' });
      }
    }
    if (resource === 'course-questions') {
      const question = await models.CourseQuestion.findById(id);
      if (!question) return res.status(404).json({ error: 'Không tìm thấy dữ liệu.' });
      if (await courseQuestionHasOpenSurvey(question)) {
        return res.status(409).json({ error: 'Không thể xóa câu hỏi khi khảo sát của học phần đang mở.' });
      }
    }
    if (resource === 'lecturer-questions') {
      const question = await models.LecturerQuestion.findById(id).select('assignment_id survey_id createdAt');
      if (!question) return res.status(404).json({ error: 'Không tìm thấy dữ liệu.' });
      if (await lecturerQuestionHasOpenSurvey(question)) {
        return res.status(409).json({ error: 'Không thể xóa câu hỏi khi đợt đánh giá đang mở.' });
      }
    }
    if (references.length && (await Promise.all(references)).some(Boolean)) {
      return res.status(409).json({ error: 'Dữ liệu đang được sử dụng và không thể xóa.' });
    }
    const result = await model.deleteOne({ _id: id });
    return result.deletedCount ? res.json({ message: 'Đã xóa dữ liệu.' }) : res.status(404).json({ error: 'Không tìm thấy dữ liệu.' });
  } catch (error) {
    return next(error);
  }
});

router.get('/admin/assignments/list', requireRole('admin'), async (req, res, next) => {
  try {
    const assignments = await models.TeachingAssignment.find()
      .populate('lecturer_id', 'full_name')
      .populate('course_id', 'title code survey_starts_at survey_ends_at')
      .populate('class_id', 'name').sort({ createdAt: -1 }).lean();
    const lecturerCodeById = await lecturerCodes(assignments.map((item) => item.lecturer_id));
    const questionSetByCourse = await courseQuestionSetMap(
      assignments.map((item) => String(item.course_id?._id || ''))
    );
    return res.json({ items: assignments.map((item) => ({
      id: String(item._id), lecturer_id: String(item.lecturer_id?._id || ''),
      lecturer_code: lecturerCodeById.get(String(item.lecturer_id?._id || '')) || '',
      course_id: String(item.course_id?._id || ''), class_id: String(item.class_id?._id || ''),
      question_set_id: questionSetByCourse.get(String(item.course_id?._id || ''))?.id || '',
      survey_starts_at: item.course_id?.survey_starts_at || null,
      survey_ends_at: item.course_id?.survey_ends_at || null,
      lecturer_name: item.lecturer_id?.full_name || '', course_title: item.course_id?.title || '',
      class_name: item.class_id?.name || '', academic_year: item.academic_year, semester: item.semester
    })) });
  } catch (error) {
    return next(error);
  }
});

router.post('/admin/assignments', requireRole('admin'), async (req, res, next) => {
  const parsed = z.object({
    lecturer_id: objectIdSchema, course_id: objectIdSchema, class_id: objectIdSchema,
    academic_year: z.string().trim().min(1).max(20), semester: z.string().trim().min(1).max(30)
  }).safeParse(req.body);
  if (!parsed.success) return badRequest(res, 'Thông tin phân công không hợp lệ.');
  try {
    const [lecturer, course, section] = await Promise.all([
      models.Lecturer.exists({ _id: parsed.data.lecturer_id }),
      models.Course.findById(parsed.data.course_id).select('_id'),
      models.ClassSection.exists({ _id: parsed.data.class_id })
    ]);
    if (!lecturer || !course || !section) return badRequest(res, 'Hãy chọn giảng viên, học phần và lớp đã tồn tại.');
    const assignment = await models.TeachingAssignment.create(parsed.data);
    return res.status(201).json({ id: String(assignment._id), message: 'Đã tạo phân công.' });
  } catch (error) {
    return next(error);
  }
});

router.get('/admin/surveys/list', requireRole('admin'), async (req, res, next) => {
  try {
    const periods = await models.SurveyPeriod.find().populate({
      path: 'assignment_id',
      populate: [{ path: 'lecturer_id', select: 'full_name' }, { path: 'course_id', select: 'title' }, { path: 'class_id', select: 'name' }]
    }).sort({ createdAt: -1 }).lean();
    const lecturerCodeById = await lecturerCodes(periods.map((period) => period.assignment_id?.lecturer_id));
    const questionSetByCourse = await courseQuestionSetMap(
      periods.map((period) => String(period.assignment_id?.course_id?._id || ''))
    );
    return res.json({ items: periods.map((period) => ({
      id: String(period._id), assignment_id: String(period.assignment_id?._id || ''),
      question_set_id: String(period.question_set_id ||
        questionSetByCourse.get(String(period.assignment_id?.course_id?._id || ''))?.id || ''),
      title: period.title, description: period.description, status: period.status,
      starts_at: period.starts_at, ends_at: period.ends_at,
      is_open: isSurveyOpen(period),
      is_continuous: Boolean(period.continuous_assignment_id),
      course_title: period.assignment_id?.course_id?.title || '',
      class_name: period.assignment_id?.class_id?.name || '',
      lecturer_name: period.assignment_id?.lecturer_id?.full_name || '',
      lecturer_code: lecturerCodeById.get(String(period.assignment_id?.lecturer_id?._id || '')) || ''
    })) });
  } catch (error) {
    return next(error);
  }
});

router.get('/admin/password-requests/list', requireRole('admin'), async (req, res, next) => {
  try {
    const requests = await models.PasswordRequest.find()
      .sort({ createdAt: -1 })
      .lean();
    return res.json({
      items: requests.map((request) => ({
        id: String(request._id),
        email: request.email,
        purpose: request.purpose,
        status: request.status,
        created_at: request.createdAt,
        reviewed_at: request.reviewedAt,
        user_id: request.user_id ? String(request.user_id) : ''
      }))
    });
  } catch (error) {
    return next(error);
  }
});

router.put('/admin/password-requests/:id/approve', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  if (!id) return badRequest(res, 'Mã yêu cầu không hợp lệ.');
  try {
    const request = await models.PasswordRequest.findById(id);
    if (!request) return res.status(404).json({ error: 'Không tìm thấy yêu cầu.' });
    if (request.status !== 'pending') return res.status(409).json({ error: 'Yêu cầu đã được xử lý.' });
    const user = await models.User.findOne({
      email: request.email,
      role: { $in: ['student', 'lecturer'] },
      is_active: true
    }).select('_id');
    if (!user) return res.status(404).json({ error: 'Không tìm thấy tài khoản đang hoạt động.' });
    const password = request.purpose === 'recover'
      ? randomPassword()
      : decryptPassword(request.requested_password_encrypted, process.env.JWT_SECRET);
    const passwordHash = await bcrypt.hash(password, 12);
    const update = await models.User.updateOne({
      _id: user._id,
      is_active: true
    }, {
      $set: { password_hash: passwordHash },
      $inc: { auth_version: 1 }
    }, { runValidators: true });
    if (!update.matchedCount) return res.status(404).json({ error: 'Không thể cập nhật tài khoản.' });
    request.status = 'approved';
    request.user_id = user._id;
    request.reviewed_by = req.user.id;
    request.reviewed_at = new Date();
    request.requested_password_encrypted = null;
    await request.save();
    return res.json({ message: 'Đã duyệt yêu cầu và cập nhật mật khẩu.' });
  } catch (error) {
    return next(error);
  }
});

router.put('/admin/password-requests/:id/reject', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  if (!id) return badRequest(res, 'Mã yêu cầu không hợp lệ.');
  try {
    const request = await models.PasswordRequest.findById(id);
    if (!request) return res.status(404).json({ error: 'Không tìm thấy yêu cầu.' });
    if (request.status !== 'pending') return res.status(409).json({ error: 'Yêu cầu đã được xử lý.' });
    request.status = 'rejected';
    request.reviewed_by = req.user.id;
    request.reviewed_at = new Date();
    request.requested_password_encrypted = null;
    await request.save();
    return res.json({ message: 'Đã từ chối yêu cầu.' });
  } catch (error) {
    return next(error);
  }
});

router.post('/admin/surveys', requireRole('admin'), async (req, res, next) => {
  const parsed = z.object({
    assignment_id: objectIdSchema,
    title: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().max(2000).optional().default(''),
    starts_at: z.string().datetime(),
    ends_at: z.string().datetime(),
    status: z.enum(['draft', 'open', 'closed']),
    question_set_id: objectIdSchema.optional()
  }).safeParse(req.body);
  if (!parsed.success || new Date(parsed.data.starts_at) >= new Date(parsed.data.ends_at)) {
    return badRequest(res, 'Thông tin khảo sát hoặc thời gian khảo sát không hợp lệ.');
  }
  try {
    const assignment = await models.TeachingAssignment.findById(parsed.data.assignment_id)
      .select('course_id academic_year semester')
      .populate('course_id', 'title');
    if (!assignment) return badRequest(res, 'Phân công giảng dạy không tồn tại.');
    const currentQuestionSet = parsed.data.question_set_id
      ? null
      : (await courseQuestionSetMap([String(assignment.course_id)]))
        .get(String(assignment.course_id));
    const questionSetId = parsed.data.question_set_id || currentQuestionSet?.id || '';
    let selectedSetQuestions = null;
    if (questionSetId) {
      const [questionSets] = await pool.execute(
        'SELECT id FROM question_sets WHERE id = ? AND is_active = TRUE',
        [questionSetId]
      );
      if (!questionSets.length) {
        return badRequest(res, 'Bộ câu hỏi được chọn không tồn tại hoặc đã bị ẩn.');
      }
      selectedSetQuestions = await questionSetQuestions(questionSetId);
      if (!isCompleteQuestionSet(selectedSetQuestions)) {
        return badRequest(res, 'Bộ câu hỏi được chọn chưa đủ 20 câu theo cấu hình yêu cầu.');
      }
    }
    const questions = selectedSetQuestions
      ? []
      : await models.SurveyQuestion.find({ is_active: true })
        .select('_id').sort({ createdAt: 1, _id: 1 }).lean();
    const courseQuestionCount = selectedSetQuestions
      ? selectedSetQuestions.length
      : await models.CourseQuestion.countDocuments({
        course_id: assignment.course_id, is_active: true
      });
    if (!questions.length && !courseQuestionCount) {
      return badRequest(res, 'Cần có ít nhất một câu hỏi chung hoặc câu hỏi của học phần đang hoạt động trước khi tạo khảo sát.');
    }
    if (questions.length + courseQuestionCount > 100) {
      return badRequest(res, 'Không thể có quá 100 câu hỏi chung và câu hỏi riêng trong một khảo sát.');
    }
    const period = await models.SurveyPeriod.create({
      assignment_id: parsed.data.assignment_id,
      title: parsed.data.title ||
        `${assignment.course_id.title.slice(0, 120)} - ${assignment.academic_year} - ${assignment.semester}`,
      description: parsed.data.description, starts_at: new Date(parsed.data.starts_at),
      ends_at: new Date(parsed.data.ends_at), status: parsed.data.status,
      question_set_id: questionSetId || null,
      questions: questions.map(({ _id: question_id }, index) => ({ question_id, position: index + 1 }))
    });
    return res.status(201).json({
      id: String(period._id), question_set_id: questionSetId || null,
      message: 'Đã tạo khảo sát.'
    });
  } catch (error) {
    return next(error);
  }
});

router.put('/admin/surveys/:id/status', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  const parsed = z.object({ status: z.enum(['draft', 'open', 'closed']) }).safeParse(req.body);
  if (!id || !parsed.success) return badRequest(res, 'Trạng thái khảo sát không hợp lệ.');
  try {
    const result = await models.SurveyPeriod.updateOne({ _id: id }, { $set: { status: parsed.data.status } });
    return result.matchedCount ? res.json({ message: 'Đã cập nhật trạng thái khảo sát.' }) : res.status(404).json({ error: 'Không tìm thấy khảo sát.' });
  } catch (error) {
    return next(error);
  }
});

router.get('/admin/enrollments/list', requireRole('admin'), async (req, res, next) => {
  try {
    const enrollments = await models.Enrollment.find()
      .populate('student_id', 'full_name email institutional_code')
      .populate('class_id', 'name').lean();
    return res.json({ items: enrollments.map((entry) => ({
      class_id: String(entry.class_id?._id || ''), student_id: String(entry.student_id?._id || ''),
      student_code: entry.student_id?.institutional_code || studentIdFromEmail(entry.student_id?.email) || '',
      full_name: entry.student_id?.full_name || '', email: entry.student_id?.email || '',
      class_name: entry.class_id?.name || ''
    })) });
  } catch (error) {
    return next(error);
  }
});

router.get('/admin/classes/:classId/students', requireRole('admin'), async (req, res, next) => {
  const classId = asId(req.params.classId);
  if (!classId || !/^[a-f\d]{24}$/i.test(classId)) {
    return badRequest(res, 'Mã lớp không hợp lệ.');
  }
  try {
    const section = await models.ClassSection.findById(classId).select('code name');
    if (!section) return res.status(404).json({ error: 'Không tìm thấy lớp học.' });
    const enrollments = await models.Enrollment.find({ class_id: classId })
      .populate('student_id', 'full_name email institutional_code')
      .sort({ createdAt: 1 })
      .lean();
    return res.json({
      class: { id: String(section._id), code: section.code, name: section.name },
      students: enrollments
        .filter((entry) => entry.student_id)
        .map((entry) => ({
          id: String(entry.student_id._id),
          full_name: entry.student_id.full_name,
          student_id: entry.student_id.institutional_code ||
            studentIdFromEmail(entry.student_id.email) || '',
          email: entry.student_id.email
        }))
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/admin/enrollments', requireRole('admin'), async (req, res, next) => {
  const parsed = z.object({ student_id: accountIdSchema, class_id: objectIdSchema }).safeParse(req.body);
  if (!parsed.success) return badRequest(res, 'Mã sinh viên hoặc lớp không hợp lệ.');
  try {
    const session = await models.User.db.startSession();
    let outcome;
    try {
      await session.withTransaction(async () => {
        const [students] = await session.connection.execute(
          'SELECT id FROM users WHERE id = ? AND role = ? AND is_active = 1 FOR UPDATE',
          [parsed.data.student_id, 'student']
        );
        if (!students.length) {
          outcome = 'missing-student';
          return;
        }
        const section = await models.ClassSection.findById(parsed.data.class_id).session(session);
        if (!section) {
          outcome = 'missing-class';
          return;
        }
        const currentEnrollment = await models.Enrollment.findOne({
          student_id: parsed.data.student_id
        }).session(session);
        if (currentEnrollment && String(currentEnrollment.class_id) === parsed.data.class_id) {
          outcome = 'unchanged';
          return;
        }
        if (currentEnrollment) {
          await models.Enrollment.deleteMany(
            { student_id: parsed.data.student_id },
            { session }
          );
        }
        await models.Enrollment.create([parsed.data], { session });
        outcome = currentEnrollment ? 'transferred' : 'created';
      });
    } finally {
      await session.endSession();
    }
    if (outcome === 'missing-student' || outcome === 'missing-class') {
      return badRequest(res, 'Tài khoản sinh viên hoặc lớp không tồn tại.');
    }
    if (outcome === 'unchanged') {
      return res.status(409).json({ error: 'Sinh viên đã thuộc lớp này.' });
    }
    return res.status(outcome === 'created' ? 201 : 200).json({
      message: outcome === 'transferred'
        ? 'Đã chuyển sinh viên sang lớp.'
        : 'Đã ghi danh sinh viên vào lớp.'
    });
  } catch (error) {
    if (duplicateError(error)) return res.status(409).json({ error: 'Sinh viên đã thuộc lớp này.' });
    return next(error);
  }
});

function resourceSchema(resource, body) {
  let schema;
  if (resource === 'lecturers') {
    schema = z.object({
      full_name: nameSchema, department: nameSchema,
      email: z.string().email().max(255).transform(normalizeEmail)
        .refine((email) => isRoleEmailValid('lecturer', email), accountEmailError('lecturer'))
    });
  } else if (resource === 'courses') {
    schema = z.object({
      code: z.string().trim().min(1).max(30),
      title: nameSchema,
      description: z.string().trim().max(2000).optional().default(''),
      lecturer_id: objectIdSchema.optional()
    });
  } else if (resource === 'classes') {
    schema = z.object({ code: z.string().trim().min(1).max(30), name: nameSchema, academic_year: z.string().trim().min(1).max(20) });
  } else if (resource === 'questions') {
    schema = z.object({
      text: z.string().trim().min(5).max(1000),
      department: z.string().trim().max(150).optional().default(''),
      question_type: z.enum(['likert', 'text']),
      is_active: z.coerce.boolean().optional()
    });
  } else if (resource === 'lecturer-questions') {
    schema = z.object({
      text: z.string().trim().min(5).max(1000),
      description: z.string().trim().max(500).optional().default(''),
      is_active: z.coerce.boolean().default(true)
    }).transform((data) => ({ ...data, category: '', is_required: true }));
  }
  if (!schema) return { success: false, error: 'Danh mục quản lý không tồn tại.' };
  return schema.safeParse(body);
}

async function lecturerQuestionHasOpenSurvey(question) {
  const liveSurveyFilter = activeSurveyFilter({ assignment_id: question.assignment_id });
  if (question.survey_id) liveSurveyFilter._id = question.survey_id;
  else liveSurveyFilter.starts_at = { $gte: question.createdAt, $lte: new Date() };
  return models.SurveyPeriod.exists(liveSurveyFilter);
}

module.exports = router;
