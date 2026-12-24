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
const { activeQuestionFilter } = require('../utils/survey-questions');

const router = express.Router();
router.use(authenticate);
const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const accountIdSchema = z.string().regex(/^(?:[a-f\d]{24}|[0-9]{9})$/i);
const institutionalCodeSchema = z.string().trim().regex(/^\d{1,20}$/);
const nameSchema = z.string().trim().min(1).max(150);
const resources = {
  lecturers: { model: models.Lecturer, fields: ['full_name', 'department', 'email'] },
  courses: { model: models.Course, fields: ['code', 'title', 'description'] },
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

const continuousSurveyEnd = new Date('9999-12-31T23:59:59.999Z');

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
      models.SurveyPeriod.countDocuments({
        ...scope, status: 'open', starts_at: { $lte: new Date() }, ends_at: { $gte: new Date() }
      }),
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

router.get('/surveys/available', requireRole('student'), async (req, res, next) => {
  try {
    const policy = await getEvaluationPolicy();
    const [student, enrollments] = await Promise.all([
      models.User.findOne({ _id: req.user.id, role: 'student' }).select('department').lean(),
      models.Enrollment.find({ student_id: req.user.id }).select('class_id').lean()
    ]);
    if (!student) return res.status(404).json({ error: 'Không tìm thấy tài khoản sinh viên.' });
    const classIds = enrollments.map((entry) => entry.class_id);
    const assignments = await models.TeachingAssignment.find({ class_id: { $in: classIds } })
      .populate('lecturer_id', 'full_name')
      .populate('course_id', 'title code')
      .populate('class_id', 'name').lean();
    const assignmentById = new Map(assignments.map((assignment) => [String(assignment._id), assignment]));
    const now = new Date();
    const manualPeriods = await models.SurveyPeriod.find({
      assignment_id: { $in: assignments.map((assignment) => assignment._id) },
      continuous_assignment_id: null,
      status: 'open', starts_at: { $lte: now }, ends_at: { $gte: now }
    }).sort({ ends_at: 1 }).lean();
    const assignmentsWithManualSurveys = new Set(manualPeriods.map((period) => String(period.assignment_id)));
    const sharedQuestionCount = await models.SurveyQuestion.countDocuments(activeQuestionFilter(student.department));
    const continuousPeriods = await Promise.all(assignments.map(async (assignment) => {
      if (assignmentsWithManualSurveys.has(String(assignment._id))) return null;
      if (!sharedQuestionCount && !await models.LecturerQuestion.exists({
        lecturer_id: assignment.lecturer_id._id,
        assignment_id: assignment._id,
        is_active: true
      })) return null;
      return ensureContinuousSurveyPeriod(assignment);
    }));
    const periods = [...manualPeriods, ...continuousPeriods.filter(Boolean)]
      .sort((left, right) => new Date(left.ends_at) - new Date(right.ends_at));
    const scopes = periods.map((period) => {
      const assignment = assignmentById.get(String(period.assignment_id));
      return assignment ? submissionScopeKey(policy, period, assignment) : '';
    }).filter(Boolean);
    const records = await models.SubmissionRecord.find({
      scope_key: { $in: scopes }, student_id: req.user.id
    }).select('scope_key attempts survey_id').lean();
    const recordsByScope = new Map(records.map((record) => [record.scope_key, record]));
    const legacyFilter = policy.scope === 'survey'
      ? { survey_id: { $in: periods.map((period) => period._id) }, student_id: req.user.id }
      : { assignment_id: { $in: assignments.map((assignment) => assignment._id) }, student_id: req.user.id };
    const legacy = await models.SubmissionEligibility.find(legacyFilter)
      .select('survey_id assignment_id academic_year semester').lean();
    return res.json({
      surveys: periods.map((period) => {
        const assignment = assignmentById.get(String(period.assignment_id));
        const scopeKey = assignment ? submissionScopeKey(policy, period, assignment) : '';
        const record = recordsByScope.get(scopeKey);
        const legacySubmission = legacy.some((entry) => policy.scope === 'survey'
          ? String(entry.survey_id) === String(period._id)
          : String(entry.assignment_id) === String(assignment?._id) &&
            entry.academic_year === assignment?.academic_year &&
            entry.semester === assignment?.semester);
        const attemptsUsed = record?.attempts || (legacySubmission ? 1 : 0);
        return {
          id: String(period._id), title: period.title, course_title: assignment?.course_id?.title || '',
          class_name: assignment?.class_id?.name || '', lecturer_name: assignment?.lecturer_id?.full_name || '',
          ends_at: period.ends_at,
          continuous: Boolean(period.continuous_assignment_id),
          submitted: Boolean(record && String(record.survey_id) === String(period._id)) || legacySubmission,
          attemptsUsed,
          attemptsRemaining: Math.max(0, policy.max_submissions - attemptsUsed),
          maxSubmissions: policy.max_submissions,
          allowRevisions: policy.allow_revisions
        };
      })
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/surveys/:id', requireRole('student'), async (req, res, next) => {
  const surveyId = asId(req.params.id);
  if (!surveyId) return badRequest(res, 'Mã khảo sát không hợp lệ.');
  try {
    const period = await models.SurveyPeriod.findOne({
      _id: surveyId, status: 'open', starts_at: { $lte: new Date() }, ends_at: { $gte: new Date() }
    }).populate({
      path: 'assignment_id',
      populate: [{ path: 'course_id', select: 'title' }, { path: 'lecturer_id', select: 'full_name' }]
    });
    if (!period) return res.status(404).json({ error: 'Không tìm thấy khảo sát đang mở.' });
    const eligible = await models.Enrollment.exists({
      student_id: req.user.id, class_id: period.assignment_id.class_id
    });
    if (!eligible) return res.status(404).json({ error: 'Bạn không thuộc lớp được đánh giá.' });
    const student = await models.User.findOne({ _id: req.user.id, role: 'student' })
      .select('department').lean();
    if (!student) return res.status(404).json({ error: 'Không tìm thấy tài khoản sinh viên.' });
    const policy = await getEvaluationPolicy();
    const scopeKey = submissionScopeKey(policy, period, period.assignment_id);
    const submissionRecord = await models.SubmissionRecord.findOne({
      scope_key: scopeKey, student_id: req.user.id
    }).select('attempts');
    const legacyFilter = policy.scope === 'survey'
      ? { survey_id: period._id, student_id: req.user.id }
      : {
          assignment_id: period.assignment_id._id, academic_year: period.assignment_id.academic_year,
          semester: period.assignment_id.semester, student_id: req.user.id
        };
    const legacySubmission = await models.SubmissionEligibility.exists(legacyFilter);
    const attemptsUsed = submissionRecord?.attempts || (legacySubmission ? 1 : 0);
    if (legacySubmission && !submissionRecord) {
      return res.status(409).json({ error: 'Bạn đã gửi đánh giá cho khảo sát này.' });
    }
    if (attemptsUsed >= policy.max_submissions) {
      return res.status(409).json({ error: 'Bạn đã sử dụng hết số lần gửi đánh giá được phép.' });
    }
    if (attemptsUsed && !policy.allow_revisions) {
      return res.status(409).json({ error: 'Bạn đã gửi đánh giá cho khảo sát này.' });
    }
    const questions = await models.SurveyQuestion.find(activeQuestionFilter(student.department))
      .sort({ createdAt: 1, _id: 1 }).lean();
    const positionById = new Map(period.questions.map((entry) => [String(entry.question_id), entry.position]));
    const standardQuestions = questions
      .sort((a, b) => (positionById.get(String(a._id)) || Number.MAX_SAFE_INTEGER) -
        (positionById.get(String(b._id)) || Number.MAX_SAFE_INTEGER))
      .map((question) => ({
        id: String(question._id), text: question.text,
        question_type: question.question_type || 'likert',
        required: (question.question_type || 'likert') === 'likert', additional: false
      }));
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
        required: true,
        additional: true
      }))
    ];
    if (!ordered.length) return res.status(409).json({ error: 'Khảo sát chưa có câu hỏi.' });
    return res.json({
      survey: {
        id: String(period._id), title: period.title, description: period.description,
        course_title: period.assignment_id.course_id.title,
        lecturer_name: period.assignment_id.lecturer_id.full_name,
        ends_at: period.ends_at,
        continuous: Boolean(period.continuous_assignment_id),
        attemptsUsed,
        attemptsRemaining: policy.max_submissions - attemptsUsed,
        maxSubmissions: policy.max_submissions,
        allowRevisions: policy.allow_revisions
      },
      questions: ordered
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
        _id: surveyId, status: 'open', starts_at: { $lte: new Date() }, ends_at: { $gte: new Date() }
      }).session(session);
      if (!period) {
        const error = new Error('Khảo sát không còn mở.');
        error.status = 404;
        throw error;
      }
      const assignment = await models.TeachingAssignment.findById(period.assignment_id).session(session);
      const enrollment = assignment && await models.Enrollment.findOne({
        student_id: req.user.id, class_id: assignment.class_id
      }).session(session);
      if (!enrollment) {
        const error = new Error('Bạn không thuộc lớp được đánh giá.');
        error.status = 403;
        throw error;
      }
      const student = await models.User.findOne({ _id: req.user.id, role: 'student' })
        .select('department').session(session);
      if (!student) {
        const error = new Error('Không tìm thấy tài khoản sinh viên.');
        error.status = 404;
        throw error;
      }
      const standardQuestions = await models.SurveyQuestion.find(activeQuestionFilter(student.department))
        .sort({ createdAt: 1, _id: 1 }).session(session).lean();
      const lecturerQuestions = await models.LecturerQuestion.find(
        lecturerQuestionFilter(period, assignment)
      ).session(session).lean();
      const questionById = new Map([
        ...standardQuestions.map((question) => [String(question._id), question]),
        ...lecturerQuestions.map((question) => [String(question._id), question])
      ]);
      const allowedIds = new Set(questionById.keys());
      const questionIds = parsed.data.answers.map((answer) => answer.questionId);
      const requiredIds = new Set([
        ...standardQuestions
          .filter((question) => (question.question_type || 'likert') === 'likert')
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
      submissionStatus = {
        attemptsUsed: record.attempts,
        attemptsRemaining: Math.max(0, policy.max_submissions - record.attempts),
        maxSubmissions: policy.max_submissions
      };
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    return res.status(201).json({
      message: 'Cảm ơn bạn đã gửi đánh giá ẩn danh.',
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
          report.date.toISOString(), report.responses,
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
      return res.json({ items: courses.map((item) => ({
        ...serialize(item),
        lecturer_id: String(item.lecturer_id?._id || item.lecturer_id || ''),
        lecturer_name: item.lecturer_id?.full_name || ''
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
      if (!parsed.success) return badRequest(res, 'Thông tin tài khoản không hợp lệ; mã số phải gồm tối đa 20 chữ số và mật khẩu từ 8 đến 20 ký tự.');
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
          if (await models.User.findOne({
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
            institutional_code: parsed.data.institutional_code,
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
    if (req.params.resource === 'courses') {
      const parsed = z.object({
        code: z.string().trim().min(1).max(30),
        title: nameSchema,
        description: z.string().trim().max(2000).optional().default(''),
        lecturer_id: objectIdSchema
      }).strict().safeParse(req.body);
      if (!parsed.success) return badRequest(res, 'Vui lòng nhập thông tin học phần và chọn giảng viên.');
      submittedCourse = parsed.data;
      if (!await models.Lecturer.exists({ _id: parsed.data.lecturer_id })) {
        return badRequest(res, 'Giảng viên được chọn không tồn tại.');
      }
      const course = await models.Course.create(parsed.data);
      return res.status(201).json({ id: String(course._id), message: 'Đã thêm học phần.' });
    }
    const parsed = resourceSchema(req.params.resource, req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    if (req.params.resource === 'questions') {
      if (await models.SurveyPeriod.exists({ status: 'open' })) {
        return res.status(409).json({ error: 'Không thể thay đổi câu hỏi dùng chung khi có khảo sát đang mở.' });
      }
      if (parsed.data.is_active === true && await models.SurveyQuestion.countDocuments({ is_active: true }) >= 100) {
        return badRequest(res, 'Không thể có quá 100 câu hỏi chung đang hoạt động.');
      }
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
      const duplicateCode = await models.User.findOne({
        role: 'student', institutional_code: parsed.data.institutional_code
      }).session(session);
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
        { $set: { ...studentFields, email } },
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
      const duplicateCode = await models.User.findOne({
        role: 'lecturer', institutional_code: parsed.data.institutional_code
      }).session(session);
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
      const duplicateCode = await models.User.findOne({
        role: parsed.data.role,
        institutional_code: parsed.data.institutional_code
      }).session(session);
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
        institutional_code: parsed.data.institutional_code,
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
    if (req.params.resource === 'courses' && parsed.data.lecturer_id) {
      const [course, lecturer] = await Promise.all([
        models.Course.findById(id).select('lecturer_id'),
        models.Lecturer.exists({ _id: parsed.data.lecturer_id })
      ]);
      if (!course) return res.status(404).json({ error: 'Không tìm thấy dữ liệu.' });
      if (!lecturer) return badRequest(res, 'Giảng viên được chọn không tồn tại.');
      if (String(course.lecturer_id || '') !== parsed.data.lecturer_id &&
          await models.TeachingAssignment.exists({ course_id: id })) {
        return res.status(409).json({ error: 'Không thể đổi giảng viên sở hữu khi học phần đã có phân công.' });
      }
    }
    if (req.params.resource === 'questions' && await models.SurveyPeriod.exists({ status: 'open' })) {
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

router.delete('/admin/:resource/:id', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  if (!id) return badRequest(res, 'Mã dữ liệu không hợp lệ.');
  try {
    const model = req.params.resource === 'assignments' ? models.TeachingAssignment : resources[req.params.resource]?.model;
    if (!model) return res.status(404).json({ error: 'Danh mục quản lý không tồn tại.' });
    const resource = req.params.resource;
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
        models.SurveyPeriod.exists({ status: 'open' }),
        models.SurveyPeriod.exists({ 'questions.question_id': id }),
        models.Evaluation.exists({ 'answers.question_id': id })
      ],
      'lecturer-questions': [],
      assignments: [models.SurveyPeriod.exists({ assignment_id: id })]
    }[resource] || [];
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
      .populate('lecturer_id', 'full_name').populate('course_id', 'title code').populate('class_id', 'name').sort({ createdAt: -1 }).lean();
    const lecturerCodeById = await lecturerCodes(assignments.map((item) => item.lecturer_id));
    return res.json({ items: assignments.map((item) => ({
      id: String(item._id), lecturer_id: String(item.lecturer_id?._id || ''),
      lecturer_code: lecturerCodeById.get(String(item.lecturer_id?._id || '')) || '',
      course_id: String(item.course_id?._id || ''), class_id: String(item.class_id?._id || ''),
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
      models.Course.findById(parsed.data.course_id).select('lecturer_id'),
      models.ClassSection.exists({ _id: parsed.data.class_id })
    ]);
    if (!lecturer || !course || !section) return badRequest(res, 'Hãy chọn giảng viên, học phần và lớp đã tồn tại.');
    if (String(course.lecturer_id || '') !== parsed.data.lecturer_id) {
      return badRequest(res, 'Học phần không thuộc giảng viên đã chọn.');
    }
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
    return res.json({ items: periods.map((period) => ({
      id: String(period._id), title: period.title, status: period.status, ends_at: period.ends_at,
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

router.post('/admin/surveys', requireRole('admin'), async (req, res, next) => {
  const parsed = z.object({
    assignment_id: objectIdSchema,
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(2000).optional().default(''),
    starts_at: z.string().datetime(),
    ends_at: z.string().datetime(),
    status: z.enum(['draft', 'open', 'closed'])
  }).safeParse(req.body);
  if (!parsed.success || new Date(parsed.data.starts_at) >= new Date(parsed.data.ends_at)) {
    return badRequest(res, 'Thông tin khảo sát hoặc thời gian khảo sát không hợp lệ.');
  }
  try {
    const [assignment, questions] = await Promise.all([
      models.TeachingAssignment.exists({ _id: parsed.data.assignment_id }),
      models.SurveyQuestion.find({ is_active: true }).select('_id').sort({ createdAt: 1, _id: 1 }).lean()
    ]);
    if (!assignment) return badRequest(res, 'Phân công giảng dạy không tồn tại.');
    if (!questions.length) return badRequest(res, 'Cần có ít nhất một câu hỏi chung đang hoạt động trước khi tạo khảo sát.');
    if (questions.length > 100) return badRequest(res, 'Không thể thêm quá 100 câu hỏi chung vào một khảo sát.');
    const period = await models.SurveyPeriod.create({
      assignment_id: parsed.data.assignment_id, title: parsed.data.title,
      description: parsed.data.description, starts_at: new Date(parsed.data.starts_at),
      ends_at: new Date(parsed.data.ends_at), status: parsed.data.status,
      questions: questions.map(({ _id: question_id }, index) => ({ question_id, position: index + 1 }))
    });
    return res.status(201).json({ id: String(period._id), message: 'Đã tạo khảo sát.' });
  } catch (error) {
    return next(error);
  }
});

router.put('/admin/surveys/:id/status', requireRole('admin'), async (req, res, next) => {
  const id = asId(req.params.id);
  const parsed = z.object({ status: z.enum(['draft', 'open', 'closed']) }).safeParse(req.body);
  if (!id || !parsed.success) return badRequest(res, 'Trạng thái khảo sát không hợp lệ.');
  try {
    const period = await models.SurveyPeriod.findById(id).select('continuous_assignment_id');
    if (period?.continuous_assignment_id) {
      return res.status(409).json({ error: 'Khảo sát liên tục được tự động mở cho sinh viên.' });
    }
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
  const liveSurveyFilter = { assignment_id: question.assignment_id, status: 'open' };
  if (question.survey_id) liveSurveyFilter._id = question.survey_id;
  else liveSurveyFilter.starts_at = { $gte: question.createdAt };
  return models.SurveyPeriod.exists(liveSurveyFilter);
}

module.exports = router;
