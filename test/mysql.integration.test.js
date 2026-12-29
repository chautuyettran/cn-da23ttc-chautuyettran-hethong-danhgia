const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const path = require('path');

test('MySQL-backed API persistence, authorization, evaluation limits, and private review', {
  skip: process.env.MYSQL_INTEGRATION_TESTS !== 'true'
    ? 'Set MYSQL_INTEGRATION_TESTS=true and use a dedicated *_test database.'
    : false
}, async () => {
  if (!/_test$/i.test(process.env.MYSQL_DATABASE || '')) {
    throw new Error('Integration tests refuse to run unless MYSQL_DATABASE ends in _test.');
  }
  const bcrypt = require('bcryptjs');
  const { connectDatabase, closePool, pool } = require('../backend/config/mysql');
  const { migrate } = require('../backend/scripts/migrate-mysql');
  const models = require('../backend/models');
  const { app } = require('../backend/app');
  const created = {
    users: [], lecturers: [], courses: [], courseQuestions: [], majors: [], classes: [], assignments: [], questions: [],
    lecturerQuestions: [], surveys: [], enrollments: []
  };
  let server;
  let baseUrl;

  async function cleanup() {
    const avatarDirectory = process.env.AVATAR_STORAGE_DIR ||
      path.join(__dirname, '..', 'uploads', 'avatars');
    try {
      const filenames = await fs.readdir(avatarDirectory);
      const ownedPrefixes = created.users.flatMap((id) => [`student-${id}-`, `lecturer-${id}-`]);
      await Promise.all(filenames.filter((filename) =>
        ownedPrefixes.some((prefix) => filename.startsWith(prefix))).map((filename) =>
        fs.unlink(path.join(avatarDirectory, filename)).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
        })));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (created.surveys.length) {
      await models.StudentResponseArchive.deleteMany({ survey_id: { $in: created.surveys } });
      await Promise.all([
        models.Evaluation.deleteMany({ survey_id: { $in: created.surveys } }),
        models.SubmissionRecord.deleteMany({ survey_id: { $in: created.surveys } }),
        models.SubmissionEligibility.deleteMany({ survey_id: { $in: created.surveys } })
      ]);
    }
    if (created.assignments.length) {
      await models.SubmissionRecord.deleteMany({ assignment_id: { $in: created.assignments } });
      await models.SubmissionEligibility.deleteMany({ assignment_id: { $in: created.assignments } });
    }
    if (created.enrollments.length) {
      await models.Enrollment.deleteMany({ _id: { $in: created.enrollments } });
    }
    if (created.courseQuestions.length) {
      await models.CourseQuestion.deleteMany({ _id: { $in: created.courseQuestions } });
    }
    if (created.users.length) {
      await models.Enrollment.deleteMany({ student_id: { $in: created.users } });
    }
    if (created.courses.length || created.majors.length) {
      const linkedCourseFilter = created.courses.length
        ? `course_id IN (${created.courses.map(() => '?').join(', ')})`
        : '';
      const linkedMajorFilter = created.majors.length
        ? `major_id IN (${created.majors.map(() => '?').join(', ')})`
        : '';
      await pool.execute(
        `DELETE FROM course_majors WHERE ${[linkedCourseFilter, linkedMajorFilter].filter(Boolean).join(' OR ')}`,
        [...created.courses, ...created.majors]
      );
    }
    const removals = [
      ['LecturerQuestion', created.lecturerQuestions],
      ['SurveyPeriod', created.surveys],
      ['TeachingAssignment', created.assignments],
      ['SurveyQuestion', created.questions],
      ['ClassSection', created.classes],
      ['Course', created.courses],
      ['Major', created.majors],
      ['User', created.users],
      ['Lecturer', created.lecturers]
    ];
    for (const [modelName, ids] of removals) {
      if (ids.length) await models[modelName].deleteMany({ _id: { $in: ids } });
    }
    await stopServer();
    await closePool();
  }

  async function startServer() {
    await models.EvaluationPolicy.updateOne(
      { key: 'global' },
      { $setOnInsert: {
        key: 'global',
        scope: 'survey',
        max_submissions: 1,
        allow_revisions: false,
        min_report_responses: Number(process.env.MIN_REPORT_RESPONSES || 5)
      } },
      { upsert: true, runValidators: true }
    );
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  }

  async function stopServer() {
    if (!server) return;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    server = null;
  }

  try {
    await migrate();
    await connectDatabase();
    await startServer();
    const token = `${Date.now()}${Math.floor(Math.random() * 1000000)}`;
    const password = 'Integration8!';
    const studentEmail = `${String(Math.floor(Math.random() * 1000000000)).padStart(9, '0')}@st.tvu.edu.vn`;
    const {
      provisionLecturer, provisionLecturerAccount
    } = require('../backend/services/lecturer-provisioning');

    async function request(path, { cookie, method = 'GET', body } = {}) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(cookie ? { Cookie: cookie } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      const data = response.status === 204 ? {} : await response.json();
      return { response, data };
    }

    async function login(email, loginPassword = password) {
      const { response, data } = await request('/api/auth/login', {
        method: 'POST', body: { email, password: loginPassword }
      });
      assert.equal(response.status, 200, JSON.stringify(data));
      const session = response.headers.get('set-cookie')?.match(/session=([^;]+)/)?.[1];
      assert.ok(session, 'login must issue an HTTP-only session cookie');
      return `session=${session}`;
    }

    const health = await request('/api/health');
    assert.equal(health.response.status, 200);
    assert.equal(health.data.database, 'connected');
    assert.equal((await request('/api/admin/courses')).response.status, 401);

    const admin = await models.User.create({
      full_name: 'Integration Admin', email: `integration-${token}@example.test`,
      password_hash: await bcrypt.hash(password, 4), role: 'admin'
    });
    assert.match(admin._id, /^[0-9]{9}$/);
    created.users.push(admin._id);
    const fixedAdmin = await models.User.create({
      full_name: 'Fixed Integration Admin', email: `fixed-admin-${token}@example.test`,
      password_hash: await bcrypt.hash(password, 4), role: 'admin'
    });
    assert.match(fixedAdmin._id, /^[0-9]{9}$/);
    assert.ok(Number(fixedAdmin._id) > Number(admin._id));
    created.users.push(fixedAdmin._id);
    const lecturer = await models.Lecturer.create({
      full_name: 'Integration Lecturer', department: 'Integration',
      email: `integration-${token}@tvu.edu.vn`
    });
    created.lecturers.push(lecturer._id);
    const lecturerUser = await models.User.create({
      full_name: lecturer.full_name, email: lecturer.email,
      password_hash: await bcrypt.hash(password, 4), role: 'lecturer',
      department: 'Integration', lecturer_id: lecturer._id
    });
    created.users.push(lecturerUser._id);
    const provisionedLecturer = await provisionLecturer(models.User, models.Lecturer, {
      LECTURER_NAME: 'Provisioned Integration Lecturer',
      LECTURER_EMAIL: `provisioned-${token}@tvu.edu.vn`,
      LECTURER_PASSWORD: password,
      LECTURER_DEPARTMENT: 'Integration'
    });
    created.users.push(provisionedLecturer.user._id);
    created.lecturers.push(provisionedLecturer.user.lecturer_id);
    assert.equal(provisionedLecturer.created, true);
    const repeatedProvisioning = await provisionLecturer(models.User, models.Lecturer, {
      LECTURER_NAME: 'Changed Name Must Not Apply',
      LECTURER_EMAIL: `provisioned-${token}@tvu.edu.vn`,
      LECTURER_PASSWORD: 'Different8Pass!',
      LECTURER_DEPARTMENT: 'Changed Department Must Not Apply'
    });
    assert.equal(repeatedProvisioning.created, false);
    assert.equal(repeatedProvisioning.user.full_name, 'Provisioned Integration Lecturer');
    const originalTestAccountHash = repeatedProvisioning.user.password_hash;
    await models.User.updateOne({ _id: repeatedProvisioning.user._id }, { $set: { is_active: false } });
    const reactivatedProvisioning = await provisionLecturerAccount(
      models.User,
      models.Lecturer,
      {
        name: 'Must not overwrite the existing profile',
        email: `provisioned-${token}@tvu.edu.vn`,
        password: 'Another8Pass!',
        department: 'Must not overwrite'
      },
      { activateExisting: true }
    );
    assert.equal(reactivatedProvisioning.created, false);
    assert.equal(reactivatedProvisioning.activated, true);
    assert.equal(reactivatedProvisioning.user.is_active, true);
    assert.equal(reactivatedProvisioning.user.full_name, 'Provisioned Integration Lecturer');
    assert.equal(reactivatedProvisioning.user.password_hash, originalTestAccountHash);
    const student = await models.User.create({
      full_name: 'Integration Student', email: studentEmail,
      password_hash: await bcrypt.hash(password, 4), role: 'student',
      department: 'Integration'
    });
    created.users.push(student._id);
    await assert.rejects(
      provisionLecturerAccount(models.User, models.Lecturer, {
        name: 'Wrong role',
        email: studentEmail,
        password,
        department: 'Integration'
      }),
      /không phải giảng viên/
    );
    const outsider = await models.User.create({
      full_name: 'Integration Outsider',
      email: `${String(Math.floor(Math.random() * 1000000000)).padStart(9, '0')}@st.tvu.edu.vn`,
      password_hash: await bcrypt.hash(password, 4), role: 'student'
    });
    created.users.push(outsider._id);

    const course = await models.Course.create({
      code: `IT-${token}`.slice(0, 30), title: `Integration course ${token}`,
      lecturer_id: lecturer._id
    });
    created.courses.push(course._id);
    const otherLecturer = await models.Lecturer.create({
      full_name: 'Other Integration Lecturer', department: 'Integration',
      email: `other-${token}@tvu.edu.vn`
    });
    created.lecturers.push(otherLecturer._id);
    const otherLecturerUser = await models.User.create({
      full_name: otherLecturer.full_name, email: otherLecturer.email,
      password_hash: await bcrypt.hash(password, 4), role: 'lecturer', lecturer_id: otherLecturer._id
    });
    created.users.push(otherLecturerUser._id);
    const otherCourse = await models.Course.create({
      code: `IO-${token}`.slice(0, 30), title: `Other integration course ${token}`,
      lecturer_id: otherLecturer._id
    });
    created.courses.push(otherCourse._id);
    const section = await models.ClassSection.create({
      code: `IC-${token}`.slice(0, 30), name: `Integration class ${token}`,
      academic_year: '2026-2027', semester: 'Integration'
    });
    created.classes.push(section._id);
    const otherSection = await models.ClassSection.create({
      code: `IX-${token}`.slice(0, 30), name: `Other integration class ${token}`,
      academic_year: '2026-2027', semester: 'Integration'
    });
    created.classes.push(otherSection._id);
    const assignment = await models.TeachingAssignment.create({
      lecturer_id: lecturer._id, course_id: course._id, class_id: section._id,
      academic_year: '2026-2027', semester: 'Integration'
    });
    created.assignments.push(assignment._id);
    const otherAssignment = await models.TeachingAssignment.create({
      lecturer_id: otherLecturer._id, course_id: otherCourse._id, class_id: otherSection._id,
      academic_year: '2026-2027', semester: 'Integration'
    });
    created.assignments.push(otherAssignment._id);
    const continuousAssignment = await models.TeachingAssignment.create({
      lecturer_id: otherLecturer._id, course_id: otherCourse._id, class_id: section._id,
      academic_year: '2026-2027', semester: 'Integration'
    });
    created.assignments.push(continuousAssignment._id);
    const sharedCourseAssignment = await models.TeachingAssignment.create({
      lecturer_id: otherLecturer._id, course_id: otherCourse._id, class_id: otherSection._id,
      academic_year: '2026-2027', semester: 'Integration'
    });
    created.assignments.push(sharedCourseAssignment._id);
    const integrationMajor = await models.Major.create({
      code: `INT-${token}`.slice(0, 30), title: 'Integration', is_active: true
    });
    created.majors.push(integrationMajor._id);
    const previewCourse = await models.Course.create({
      code: `IP-${token}`.slice(0, 30), title: `Preview integration course ${token}`,
      lecturer_id: lecturer._id
    });
    created.courses.push(previewCourse._id);
    const previewQuestion = await models.CourseQuestion.create({
      course_id: previewCourse._id, text: `Preview question ${token}`,
      target_type: 'course', question_type: 'likert', is_required: true, is_active: true
    });
    created.courseQuestions.push(previewQuestion._id);
    await pool.query(
      'INSERT INTO course_majors (course_id, major_id) VALUES ?',
      [[
        [course._id, integrationMajor._id],
        [otherCourse._id, integrationMajor._id],
        [previewCourse._id, integrationMajor._id]
      ]]
    );
    const question = await models.SurveyQuestion.create({
      text: 'Integration test question?', category: 'Integration', question_type: 'text'
    });
    created.questions.push(question._id);
    const departmentQuestion = await models.SurveyQuestion.create({
      text: 'Integration department question?', category: 'Integration',
      department: 'Integration', question_type: 'text'
    });
    created.questions.push(departmentQuestion._id);
    const otherDepartmentQuestion = await models.SurveyQuestion.create({
      text: 'Other department question?', category: 'Integration',
      department: 'Other Integration', question_type: 'text'
    });
    created.questions.push(otherDepartmentQuestion._id);
    const survey = await models.SurveyPeriod.create({
      assignment_id: assignment._id, title: `Integration survey ${token}`,
      starts_at: new Date(Date.now() - 60_000), ends_at: new Date(Date.now() + 60 * 60_000),
      status: 'open', questions: [{ question_id: question._id, position: 1 }]
    });
    created.surveys.push(survey._id);
    const sharedCourseSurvey = await models.SurveyPeriod.create({
      assignment_id: sharedCourseAssignment._id, title: `Shared course survey ${token}`,
      starts_at: new Date(Date.now() - 60_000), ends_at: new Date(Date.now() + 60 * 60_000),
      status: 'closed', questions: []
    });
    created.surveys.push(sharedCourseSurvey._id);
    const continuousPeriod = await models.SurveyPeriod.create({
      assignment_id: continuousAssignment._id,
      continuous_assignment_id: continuousAssignment._id,
      title: `Continuous survey ${token}`,
      starts_at: new Date(Date.now() - 60_000),
      ends_at: new Date('9999-12-31T23:59:59.999Z'),
      status: 'open',
      questions: []
    });
    created.surveys.push(continuousPeriod._id);
    const enrollment = await models.Enrollment.create({ class_id: section._id, student_id: student._id });
    created.enrollments.push(enrollment._id);

    const adminCookie = await login(admin.email);
    const lecturerCookie = await login(lecturerUser.email);
    const otherLecturerCookie = await login(otherLecturerUser.email);
    const studentCookie = await login(student.email);
    const outsiderCookie = await login(outsider.email);
    const courseCatalog = await request('/api/admin/courses', { cookie: adminCookie });
    assert.equal(courseCatalog.response.status, 200);
    const courseCatalogEntry = courseCatalog.data.items.find((item) => item.id === String(course._id));
    assert.ok(courseCatalogEntry);
    assert.equal(courseCatalogEntry.lecturer_name, lecturer.full_name);
    const formCourseCode = `FORM-${token}`.slice(0, 30);
    const formCourse = await request('/api/admin/courses', {
      cookie: adminCookie,
      method: 'POST',
      body: {
        code: formCourseCode,
        title: `Course from form ${token}`,
        description: '',
        lecturer_id: String(lecturer._id)
      }
    });
    assert.equal(formCourse.response.status, 201, JSON.stringify(formCourse.data));
    created.courses.push(formCourse.data.id);
    assert.equal(await models.TeachingAssignment.exists({
      course_id: formCourse.data.id
    }), null);
    const sameCodeOtherLecturer = await request('/api/admin/courses', {
      cookie: adminCookie,
      method: 'POST',
      body: {
        code: formCourseCode,
        title: `Same code other lecturer ${token}`,
        lecturer_id: String(otherLecturer._id)
      }
    });
    assert.equal(sameCodeOtherLecturer.response.status, 201, JSON.stringify(sameCodeOtherLecturer.data));
    created.courses.push(sameCodeOtherLecturer.data.id);
    const duplicateSameLecturer = await request('/api/admin/courses', {
      cookie: adminCookie,
      method: 'POST',
      body: {
        code: formCourseCode,
        title: `Duplicate same lecturer ${token}`,
        lecturer_id: String(lecturer._id)
      }
    });
    assert.equal(duplicateSameLecturer.response.status, 409);
    const formAssignment = await request('/api/admin/assignments', {
      cookie: adminCookie,
      method: 'POST',
      body: {
        lecturer_id: String(lecturer._id), course_id: formCourse.data.id,
        class_id: String(section._id), academic_year: '2026-2027', semester: 'Integration'
      }
    });
    assert.equal(formAssignment.response.status, 201, JSON.stringify(formAssignment.data));
    created.assignments.push(formAssignment.data.id);
    const mismatchedAssignment = await request('/api/admin/assignments', {
      cookie: adminCookie,
      method: 'POST',
      body: {
        lecturer_id: String(otherLecturer._id), course_id: formCourse.data.id,
        class_id: String(section._id), academic_year: '2026-2027', semester: 'Integration'
      }
    });
    assert.equal(mismatchedAssignment.response.status, 400);
    const adminOverview = await request('/api/overview', { cookie: adminCookie });
    assert.equal(adminOverview.response.status, 200);
    assert.equal(adminOverview.data.averageScore, null);
    const sharedLecturerQuestions = await request('/api/lecturer/shared-questions', {
      cookie: lecturerCookie
    });
    assert.equal(sharedLecturerQuestions.response.status, 200, JSON.stringify(sharedLecturerQuestions.data));
    assert.ok(sharedLecturerQuestions.data.questions.some((item) => item.text === question.text));
    assert.ok(sharedLecturerQuestions.data.questions.some((item) => item.text === departmentQuestion.text));
    assert.equal(sharedLecturerQuestions.data.questions.some((item) =>
      item.text === otherDepartmentQuestion.text), false);
    const classRoster = await request(`/api/admin/classes/${section._id}/students`, {
      cookie: adminCookie
    });
    assert.equal(classRoster.response.status, 200, JSON.stringify(classRoster.data));
    assert.ok(classRoster.data.students.some((entry) => entry.id === String(student._id)));
    assert.equal(
      (await request(`/api/admin/classes/${section._id}/students`, { cookie: studentCookie })).response.status,
      403
    );
    const autoStudentId = String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0');
    const autoStudentCode = `${autoStudentId}${String(Math.floor(Math.random() * 100000000000)).padStart(11, '0')}`;
    const autoClassCode = `AUTO-${token}`.slice(0, 30);
    const autoClassName = `Auto class ${token}`;
    const autoClassAccount = await request('/api/admin/accounts', {
      cookie: adminCookie,
      method: 'POST',
      body: {
        full_name: 'Auto Class Integration Student',
        department: 'Student Integration',
        email: `${autoStudentId}@st.tvu.edu.vn`,
        password: 'TrialPass8!',
        role: 'student',
        institutional_code: autoStudentCode,
        class_code: autoClassCode,
        class_name: autoClassName,
        academic_year: '2026-2027'
      }
    });
    assert.equal(autoClassAccount.response.status, 201, JSON.stringify(autoClassAccount.data));
    created.users.push(autoClassAccount.data.id);
    const autoClass = await models.ClassSection.findOne({ code: autoClassCode });
    assert.ok(autoClass, 'a new class is created when its code is not found');
    created.classes.push(autoClass._id);
    assert.equal(autoClass.name, autoClassName);
    const autoEnrollment = await models.Enrollment.findOne({ student_id: autoClassAccount.data.id });
    assert.equal(String(autoEnrollment.class_id), String(autoClass._id));
    const autoStudentRow = (await request('/api/admin/student-users', {
      cookie: adminCookie
    })).data.items.find((item) => item.id === autoClassAccount.data.id);
    assert.equal(autoStudentRow.institutional_code, autoStudentCode);
    assert.equal(autoStudentRow.class_name, `${autoClassCode} — ${autoClassName}`);
    const autoClassRoster = await request(`/api/admin/classes/${autoClass._id}/students`, {
      cookie: adminCookie
    });
    assert.equal(autoClassRoster.data.students[0].student_id, autoStudentCode);

    const managedStudentId = `${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0')}`;
    const managedStudentEmail = `${managedStudentId}@st.tvu.edu.vn`;
    const managedStudentPassword = 'TrialPass8!';
    const managedStudent = await request('/api/admin/accounts', {
      cookie: adminCookie, method: 'POST',
      body: {
        full_name: 'Managed Integration Student', department: 'Student Integration', email: managedStudentEmail,
        password: managedStudentPassword, role: 'student',
        institutional_code: managedStudentId, class_code: section.code
      }
    });
    assert.equal(managedStudent.response.status, 201, JSON.stringify(managedStudent.data));
    assert.equal(managedStudent.data.message, 'Cấp tài khoản thành công');
    assert.match(managedStudent.data.id, /^[0-9]{9}$/);
    assert.ok(Number(managedStudent.data.id) > Number(fixedAdmin._id));
    created.users.push(managedStudent.data.id);
    const managedInitialEnrollment = await models.Enrollment.findOne({
      student_id: managedStudent.data.id
    });
    assert.equal(String(managedInitialEnrollment.class_id), String(section._id));
    const duplicateEnrollment = await request('/api/admin/enrollments', {
      cookie: adminCookie,
      method: 'POST',
      body: { student_id: managedStudent.data.id, class_id: String(section._id) }
    });
    assert.equal(duplicateEnrollment.response.status, 409);
    const transferredStudent = await request('/api/admin/enrollments', {
      cookie: adminCookie,
      method: 'POST',
      body: { student_id: managedStudent.data.id, class_id: String(otherSection._id) }
    });
    assert.equal(transferredStudent.response.status, 200, JSON.stringify(transferredStudent.data));
    const managedEnrollments = await models.Enrollment.find({
      student_id: managedStudent.data.id
    }).lean();
    assert.equal(managedEnrollments.length, 1, 'admin transfer must leave one class per student');
    assert.equal(String(managedEnrollments[0].class_id), String(otherSection._id));
    const updatedRoster = await request(`/api/admin/classes/${otherSection._id}/students`, {
      cookie: adminCookie
    });
    assert.ok(updatedRoster.data.students.some((entry) =>
      entry.id === managedStudent.data.id && entry.student_id === managedStudentId));
    const duplicateStudent = await request('/api/admin/accounts', {
      cookie: adminCookie, method: 'POST',
      body: {
        full_name: 'Duplicate Student', department: 'Student Integration', email: managedStudentEmail,
        password: managedStudentPassword, role: 'student',
        institutional_code: managedStudentId, class_code: section.code
      }
    });
    assert.equal(duplicateStudent.response.status, 409);
    assert.equal(duplicateStudent.data.error, 'Tài khoản đã có trên hệ thống');
    const managedLecturerEmail = `managed-${token}@tvu.edu.vn`;
    const managedLecturerPassword = 'Lecturer8Pass!';
    const managedLecturerCode = `${token}0`.slice(0, 20);
    const managedLecturer = await request('/api/admin/accounts', {
      cookie: adminCookie, method: 'POST',
      body: {
        full_name: 'Managed Integration Lecturer', department: 'Integration', email: managedLecturerEmail,
        password: managedLecturerPassword, role: 'lecturer',
        institutional_code: managedLecturerCode
      }
    });
    assert.equal(managedLecturer.response.status, 201, JSON.stringify(managedLecturer.data));
    assert.match(managedLecturer.data.id, /^[0-9]{9}$/);
    assert.ok(Number(managedLecturer.data.id) > Number(managedStudent.data.id));
    const managedLecturerUser = await models.User.findById(managedLecturer.data.id);
    const managedLecturerProfile = await models.Lecturer.findById(managedLecturerUser.lecturer_id);
    assert.equal(managedLecturerProfile.full_name, 'Managed Integration Lecturer');
    assert.equal(managedLecturerProfile.department, 'Integration');
    created.lecturers.push(managedLecturerProfile._id);
    created.users.push(managedLecturer.data.id);
    assert.equal((await request('/api/admin/accounts', { cookie: adminCookie })).data.items
      .some((item) => item.id === managedStudent.data.id && item.role === 'student' &&
        item.department === 'Student Integration' && item.institutional_code === managedStudentId), true);
    const managedStudentList = await request('/api/admin/student-users', { cookie: adminCookie });
    assert.equal(managedStudentList.data.items
      .some((item) => item.id === managedStudent.data.id &&
        item.institutional_code === managedStudentId &&
        item.class_id === String(otherSection._id) &&
        item.class_name === `Other integration class ${token}`), true);
    assert.equal((await request('/api/admin/lecturer-users', { cookie: adminCookie })).data.items
      .some((item) => item.id === managedLecturer.data.id &&
        item.institutional_code === managedLecturerCode), true);
    const updatedManagedStudent = await request(`/api/admin/student-users/${managedStudent.data.id}`, {
      cookie: adminCookie, method: 'PUT',
      body: {
        institutional_code: managedStudentId,
        full_name: 'Updated Managed Student', department: 'Updated Student Faculty',
        email: managedStudentEmail
      }
    });
    assert.equal(updatedManagedStudent.response.status, 200, JSON.stringify(updatedManagedStudent.data));
    assert.equal((await models.User.findById(managedStudent.data.id)).department, 'Updated Student Faculty');
    let updatedStudentEnrollment = await models.Enrollment.findOne({
      student_id: managedStudent.data.id
    });
    assert.equal(String(updatedStudentEnrollment.class_id), String(otherSection._id));
    const updatedManagedStudentClass = await request(`/api/admin/student-users/${managedStudent.data.id}`, {
      cookie: adminCookie, method: 'PUT',
      body: {
        institutional_code: managedStudentId,
        full_name: 'Updated Managed Student', department: 'Updated Student Faculty',
        email: managedStudentEmail, class_id: String(section._id)
      }
    });
    assert.equal(updatedManagedStudentClass.response.status, 200, JSON.stringify(updatedManagedStudentClass.data));
    updatedStudentEnrollment = await models.Enrollment.findOne({
      student_id: managedStudent.data.id
    });
    assert.equal(String(updatedStudentEnrollment.class_id), String(section._id));
    const managedStudentCookie = await login(managedStudentEmail, managedStudentPassword);
    const selfAddedPhone = await request('/api/student/profile', {
      cookie: managedStudentCookie,
      method: 'PATCH',
      body: {
        full_name: 'Updated Managed Student',
        phone_number: '+84901234567',
        github_url: ''
      }
    });
    assert.equal(selfAddedPhone.response.status, 200, JSON.stringify(selfAddedPhone.data));
    assert.equal(selfAddedPhone.data.profile.phoneNumber, '+84901234567');
    assert.equal(selfAddedPhone.data.profile.studentId, managedStudentId);
    assert.equal((await models.User.findById(managedStudent.data.id)).phone_verified, false);
    const verifiedPhone = await request(`/api/admin/users/${managedStudent.data.id}/phone-verification`, {
      cookie: adminCookie, method: 'PUT', body: { phone_verified: true }
    });
    assert.equal(verifiedPhone.response.status, 200, JSON.stringify(verifiedPhone.data));
    let managedStudentRecord = await models.User.findById(managedStudent.data.id);
    assert.equal(managedStudentRecord.phone_number, '+84901234567');
    assert.equal(managedStudentRecord.phone_verified, true);
    const adminPhoneEdit = await request(`/api/admin/users/${managedStudent.data.id}`, {
      cookie: adminCookie, method: 'PUT',
      body: {
        full_name: 'Updated Managed Student', department: 'Updated Student Faculty',
        email: managedStudentEmail, password: '', role: 'student',
        institutional_code: managedStudentId,
        phone_number: '+84987654321'
      }
    });
    assert.equal(adminPhoneEdit.response.status, 400);
    managedStudentRecord = await models.User.findById(managedStudent.data.id);
    assert.equal(managedStudentRecord.phone_number, '+84901234567');
    const unverifiedPhone = await request(`/api/admin/users/${managedStudent.data.id}/phone-verification`, {
      cookie: adminCookie, method: 'PUT', body: { phone_verified: false }
    });
    assert.equal(unverifiedPhone.response.status, 200, JSON.stringify(unverifiedPhone.data));
    assert.equal((await models.User.findById(managedStudent.data.id)).phone_verified, false);
    const updatedManagedLecturer = await request(`/api/admin/lecturer-users/${managedLecturer.data.id}`, {
      cookie: adminCookie, method: 'PUT',
      body: {
        institutional_code: managedLecturerCode,
        full_name: 'Updated Managed Lecturer', department: 'Updated Lecturer Faculty',
        email: managedLecturerEmail
      }
    });
    assert.equal(updatedManagedLecturer.response.status, 200, JSON.stringify(updatedManagedLecturer.data));
    const updatedLecturerProfile = await models.Lecturer.findById(managedLecturerUser.lecturer_id);
    assert.equal(updatedLecturerProfile.full_name, 'Updated Managed Lecturer');
    assert.equal(updatedLecturerProfile.department, 'Updated Lecturer Faculty');
    assert.equal((await request('/api/auth/login', {
      method: 'POST', body: { email: managedStudentEmail, password: managedStudentPassword }
    })).response.status, 200);
    assert.equal((await request('/api/auth/login', {
      method: 'POST', body: { email: managedLecturerEmail, password: managedLecturerPassword }
    })).response.status, 200);
    assert.equal((await request('/api/admin/users', {
      cookie: adminCookie, method: 'POST',
      body: {
        full_name: 'Not an admin', email: `test-admin-${token}@example.test`,
        password: 'TrialPass8!', role: 'admin'
      }
    })).response.status, 400);
    assert.equal((await request(`/api/admin/users/${fixedAdmin._id}`, {
      cookie: adminCookie, method: 'PUT',
      body: {
        full_name: fixedAdmin.full_name, department: 'Integration', email: `${managedStudentId}@st.tvu.edu.vn`, role: 'student',
        password: '', institutional_code: managedStudentId
      }
    })).response.status, 403);
    assert.equal((await request(`/api/admin/users/${fixedAdmin._id}/status`, {
      cookie: adminCookie, method: 'PUT', body: { is_active: false }
    })).response.status, 403);
    const lateGlobalQuestion = await models.SurveyQuestion.create({
      text: `Global question added later ${token}`, category: 'Global integration', question_type: 'likert'
    });
    created.questions.push(lateGlobalQuestion._id);
    const blockedGlobalQuestionChange = await request('/api/admin/questions', {
      cookie: adminCookie, method: 'POST',
      body: { text: `Blocked global question ${token}`, question_type: 'likert' }
    });
    assert.equal(blockedGlobalQuestionChange.response.status, 409);
    const normalizedLecturerLogin = await request('/api/auth/login', {
      method: 'POST',
      body: { email: ` ${lecturerUser.email.toUpperCase()} `, password }
    });
    assert.equal(normalizedLecturerLogin.response.status, 200);
    assert.equal(normalizedLecturerLogin.data.user.role, 'lecturer');
    assert.equal(
      (await request('/api/auth/login', {
        method: 'POST',
        body: { email: lecturerUser.email, password: 'incorrect-password' }
      })).response.status,
      401
    );
    await models.User.updateOne({ _id: lecturerUser._id }, { $set: { is_active: false } });
    assert.equal(
      (await request('/api/auth/login', { method: 'POST', body: { email: lecturerUser.email, password } })).response.status,
      401
    );
    await models.User.updateOne({ _id: lecturerUser._id }, { $set: { is_active: true } });
    assert.equal((await request('/api/admin/courses', { cookie: studentCookie })).response.status, 403);

    const apiSurvey = await request('/api/admin/surveys', {
      cookie: adminCookie, method: 'POST',
      body: {
        assignment_id: String(assignment._id), title: `API survey ${token}`,
        starts_at: new Date(Date.now() + 60 * 60_000).toISOString(),
        ends_at: new Date(Date.now() + 2 * 60 * 60_000).toISOString(),
        status: 'draft', question_ids: [String(question._id)]
      }
    });
    assert.equal(apiSurvey.response.status, 201, JSON.stringify(apiSurvey.data));
    created.surveys.push(apiSurvey.data.id);
    const surveyList = await request('/api/admin/surveys/list', { cookie: adminCookie });
    assert.ok(surveyList.data.items.some((item) => item.id === apiSurvey.data.id));

    const invalidCourse = await request('/api/admin/courses', {
      cookie: adminCookie, method: 'POST', body: { code: '', title: '' }
    });
    assert.equal(invalidCourse.response.status, 400);
    const createdCourse = await request('/api/admin/courses', {
      cookie: adminCookie, method: 'POST',
      body: {
        code: `CRUD-${token}`.slice(0, 30), title: `CRUD verification ${token}`,
        lecturer_id: String(lecturer._id)
      }
    });
    assert.equal(createdCourse.response.status, 201, JSON.stringify(createdCourse.data));
    const managedCourseId = createdCourse.data.id;
    created.courses.push(managedCourseId);
    const adminCourses = await request('/api/admin/courses', { cookie: adminCookie });
    assert.ok(adminCourses.data.items.some((item) => item.id === managedCourseId));
    assert.ok(adminCourses.data.items.every((item) => !Object.hasOwn(item, 'password_hash')));
    const updatedCourse = await request(`/api/admin/courses/${managedCourseId}`, {
      cookie: adminCookie, method: 'PUT',
      body: { code: `CRUD-${token}`.slice(0, 30), title: `Updated verification ${token}` }
    });
    assert.equal(updatedCourse.response.status, 200);
    const storedCourse = await models.Course.findById(managedCourseId).lean();
    assert.equal(storedCourse.title, `Updated verification ${token}`);
    const deletedCourse = await request(`/api/admin/courses/${managedCourseId}`, {
      cookie: adminCookie, method: 'DELETE'
    });
    assert.equal(deletedCourse.response.status, 200);
    assert.equal(await models.Course.exists({ _id: managedCourseId }), null);

    const persistentCourse = await request('/api/admin/courses', {
      cookie: adminCookie, method: 'POST',
      body: {
        code: `RESTART-${token}`.slice(0, 30), title: `Restart persistence ${token}`,
        lecturer_id: String(lecturer._id)
      }
    });
    assert.equal(persistentCourse.response.status, 201, JSON.stringify(persistentCourse.data));
    created.courses.push(persistentCourse.data.id);
    await stopServer();
    await startServer();
    const afterRestart = await request('/api/admin/courses', { cookie: adminCookie });
    assert.ok(afterRestart.data.items.some((item) => item.id === persistentCourse.data.id));
    const accountsAfterRestart = await request('/api/admin/users', { cookie: adminCookie });
    assert.ok(accountsAfterRestart.data.items.some((item) => item.id === managedStudent.data.id));
    assert.ok(accountsAfterRestart.data.items.some((item) => item.id === managedLecturer.data.id));
    assert.equal((await request('/api/auth/login', {
      method: 'POST', body: { email: managedStudentEmail, password: managedStudentPassword }
    })).response.status, 200);
    const removePersistentCourse = await request(`/api/admin/courses/${persistentCourse.data.id}`, {
      cookie: adminCookie, method: 'DELETE'
    });
    assert.equal(removePersistentCourse.response.status, 200);

    const available = await request('/api/surveys/available', { cookie: studentCookie });
    assert.equal(available.response.status, 200, JSON.stringify(available.data));
    assert.ok(available.data.surveys.some((item) => item.id === String(survey._id)));
    const continuousSurvey = available.data.surveys.find((item) =>
      item.continuous && item.course_title === otherCourse.title);
    assert.ok(continuousSurvey, 'students should see every survey for their major');
    const simultaneousSurvey = await request('/api/admin/surveys', {
      cookie: adminCookie, method: 'POST',
      body: {
        assignment_id: String(continuousAssignment._id),
        title: `Simultaneous survey ${token}`,
        starts_at: new Date(Date.now() - 60_000).toISOString(),
        ends_at: new Date(Date.now() + 60 * 60_000).toISOString(),
        status: 'draft'
      }
    });
    assert.equal(simultaneousSurvey.response.status, 201, JSON.stringify(simultaneousSurvey.data));
    created.surveys.push(simultaneousSurvey.data.id);
    const availableAgain = await request('/api/surveys/available', { cookie: studentCookie });
    const concurrentlyAvailable = availableAgain.data.surveys.filter((item) =>
      item.course_id === String(otherCourse._id));
    assert.ok(concurrentlyAvailable.some((item) => item.continuous));
    assert.ok(concurrentlyAvailable.some((item) => item.id === simultaneousSurvey.data.id));
    const [questionSetRows] = await pool.execute(
      'SELECT id FROM question_sets WHERE is_active = TRUE ORDER BY title LIMIT 1'
    );
    assert.ok(questionSetRows.length);
    const appliedQuestionSetId = String(questionSetRows[0].id);
    const [appliedQuestionRows] = await pool.execute(
      `SELECT bank_question_id FROM question_set_questions
       WHERE question_set_id = ? ORDER BY position`,
      [appliedQuestionSetId]
    );
    const [courseQuestionSetBefore] = await pool.execute(
      'SELECT question_set_id FROM course_question_sets WHERE course_id = ?',
      [otherCourse._id]
    );
    const majorSurvey = await request('/api/admin/surveys', {
      cookie: adminCookie, method: 'POST',
      body: {
        assignment_id: String(sharedCourseAssignment._id),
        question_set_id: appliedQuestionSetId,
        title: `Major-wide survey ${token}`,
        starts_at: new Date(Date.now() - 60_000).toISOString(),
        ends_at: new Date(Date.now() + 60 * 60_000).toISOString(),
        status: 'open'
      }
    });
    assert.equal(majorSurvey.response.status, 201, JSON.stringify(majorSurvey.data));
    created.surveys.push(majorSurvey.data.id);
    const nextMajorSurvey = await request('/api/admin/surveys', {
      cookie: adminCookie, method: 'POST',
      body: {
        assignment_id: String(sharedCourseAssignment._id),
        question_set_id: appliedQuestionSetId,
        starts_at: new Date(Date.now() - 60_000).toISOString(),
        ends_at: new Date(Date.now() + 60 * 60_000).toISOString(),
        status: 'draft'
      }
    });
    assert.equal(nextMajorSurvey.response.status, 201, JSON.stringify(nextMajorSurvey.data));
    created.surveys.push(nextMajorSurvey.data.id);
    const [sourcePeriod, nextPeriod] = await Promise.all([
      models.SurveyPeriod.findById(majorSurvey.data.id).lean(),
      models.SurveyPeriod.findById(nextMajorSurvey.data.id).lean()
    ]);
    assert.notEqual(String(sourcePeriod._id), String(nextPeriod._id));
    assert.equal(String(sourcePeriod.assignment_id), String(nextPeriod.assignment_id));
    assert.equal(String(sourcePeriod.question_set_id), appliedQuestionSetId);
    assert.equal(String(nextPeriod.question_set_id), appliedQuestionSetId);
    assert.ok(nextPeriod.title.includes(otherCourse.title));
    assert.ok(nextPeriod.title.includes('2026-2027'));
    assert.deepEqual(nextPeriod.questions, []);
    const [courseQuestionSetAfter] = await pool.execute(
      'SELECT question_set_id FROM course_question_sets WHERE course_id = ?',
      [otherCourse._id]
    );
    assert.deepEqual(
      courseQuestionSetAfter.map((row) => String(row.question_set_id)),
      courseQuestionSetBefore.map((row) => String(row.question_set_id))
    );
    const studentCatalog = await request('/api/student/catalog', { cookie: studentCookie });
    assert.equal(studentCatalog.response.status, 200, JSON.stringify(studentCatalog.data));
    assert.equal(studentCatalog.data.major.title, 'Integration');
    assert.ok(studentCatalog.data.courses.some((item) => item.id === String(course._id)));
    assert.ok(studentCatalog.data.courses.some((item) => item.id === String(otherCourse._id)));
    const previewCourseResult = studentCatalog.data.courses.find((item) =>
      item.id === String(previewCourse._id));
    assert.ok(previewCourseResult);
    assert.ok(previewCourseResult.preview_questions.some((item) => item.id === String(previewQuestion._id)));
    assert.ok(studentCatalog.data.surveys.some((item) => item.id === String(sharedCourseSurvey._id) &&
      item.is_open === false && item.can_submit === false));
    assert.ok(studentCatalog.data.surveys.some((item) => item.id === majorSurvey.data.id &&
      item.is_open === true && item.can_submit === true));
    assert.ok(studentCatalog.data.surveys.some((item) => item.id === nextMajorSurvey.data.id &&
      item.is_open === true && item.can_submit === true));
    const closedPreview = await request(`/api/surveys/${sharedCourseSurvey._id}`, {
      cookie: studentCookie
    });
    assert.equal(closedPreview.response.status, 200, JSON.stringify(closedPreview.data));
    assert.equal(closedPreview.data.survey.can_submit, false);
    const nonEnrolledSurvey = await request(`/api/surveys/${majorSurvey.data.id}`, {
      cookie: studentCookie
    });
    assert.equal(nonEnrolledSurvey.response.status, 200, JSON.stringify(nonEnrolledSurvey.data));
    const appliedQuestionIds = new Set(appliedQuestionRows.map((row) => String(row.bank_question_id)));
    const returnedQuestionIds = new Set(nonEnrolledSurvey.data.questions.map((question) => question.id));
    assert.ok([...appliedQuestionIds].every((questionId) => returnedQuestionIds.has(questionId)));
    const nonEnrolledAnswers = nonEnrolledSurvey.data.questions.map((item) =>
      item.question_type === 'text'
        ? { questionId: item.id, responseText: 'Phản hồi theo đúng chuyên ngành.' }
        : { questionId: item.id, score: 4 });
    const nonEnrolledSubmission = await request(`/api/surveys/${majorSurvey.data.id}/submit`, {
      cookie: studentCookie, method: 'POST', body: { answers: nonEnrolledAnswers }
    });
    assert.equal(nonEnrolledSubmission.response.status, 201, JSON.stringify(nonEnrolledSubmission.data));
    const archivedMajorResponse = await models.StudentResponseArchive.findOne({
      survey_id: majorSurvey.data.id, student_id: student._id
    }).lean();
    assert.ok(archivedMajorResponse);
    assert.equal(archivedMajorResponse.answers.length, nonEnrolledAnswers.length);
    const closeScheduledSurvey = await request(`/api/admin/surveys/${majorSurvey.data.id}/status`, {
      cookie: adminCookie, method: 'PUT', body: { status: 'closed' }
    });
    assert.equal(closeScheduledSurvey.response.status, 200, JSON.stringify(closeScheduledSurvey.data));
    const closedStudentCatalog = await request('/api/student/catalog', { cookie: studentCookie });
    assert.ok(closedStudentCatalog.data.surveys.some((item) =>
      item.id === majorSurvey.data.id && item.is_open === false && item.can_submit === false));
    assert.equal((await request(`/api/surveys/${majorSurvey.data.id}`, {
      cookie: otherLecturerCookie
    })).response.status, 403);
    assert.equal((await request(`/api/surveys/${majorSurvey.data.id}`, {
      cookie: outsiderCookie
    })).response.status, 404);
    assert.equal((await request(`/api/surveys/${continuousSurvey.id}`, {
      cookie: outsiderCookie
    })).response.status, 404);
    const continuousQuestion = await models.LecturerQuestion.create({
      lecturer_id: otherLecturer._id,
      assignment_id: continuousAssignment._id,
      text: `Continuous survey question ${token}`,
      category: 'Integration',
      question_type: 'likert',
      is_active: true
    });
    created.lecturerQuestions.push(continuousQuestion._id);
    const continuousDetails = await request(`/api/surveys/${continuousSurvey.id}`, { cookie: studentCookie });
    assert.equal(continuousDetails.response.status, 200, JSON.stringify(continuousDetails.data));
    assert.equal(continuousDetails.data.survey.continuous, true);
    assert.ok(continuousDetails.data.questions.some((item) => item.id === String(continuousQuestion._id)));
    const continuousAnswers = continuousDetails.data.questions.map((item) => item.question_type === 'text'
      ? { questionId: item.id, responseText: 'Phản hồi tự động liên tục.' }
      : { questionId: item.id, score: 4 });
    const continuousSubmission = await request(`/api/surveys/${continuousSurvey.id}/submit`, {
      cookie: studentCookie, method: 'POST', body: { answers: continuousAnswers }
    });
    assert.equal(continuousSubmission.response.status, 201, JSON.stringify(continuousSubmission.data));
    const continuousAdminList = await request('/api/admin/surveys/list', { cookie: adminCookie });
    assert.ok(continuousAdminList.data.items.some((item) =>
      item.id === continuousSurvey.id && item.is_continuous));
    const closeContinuousSurvey = await request(`/api/admin/surveys/${continuousSurvey.id}/status`, {
      cookie: adminCookie, method: 'PUT', body: { status: 'closed' }
    });
    assert.equal(closeContinuousSurvey.response.status, 200);
    const closedContinuousPreview = await request(`/api/surveys/${continuousSurvey.id}`, {
      cookie: studentCookie
    });
    assert.equal(closedContinuousPreview.response.status, 200, JSON.stringify(closedContinuousPreview.data));
    assert.equal(closedContinuousPreview.data.survey.status, 'closed');
    assert.equal(closedContinuousPreview.data.survey.can_submit, false);
    assert.equal(closedContinuousPreview.data.survey.review_available, true);
    assert.equal(closedContinuousPreview.data.review.personalResponseUnavailable, false);
    assert.equal(closedContinuousPreview.data.review.personalResponse.answers.length,
      continuousAnswers.length);
    assert.equal(
      closedContinuousPreview.data.review.results.responses >=
        closedContinuousPreview.data.review.results.minimumResponses,
      !closedContinuousPreview.data.review.results.suppressed
    );
    const reopenContinuousSurvey = await request(`/api/admin/surveys/${continuousSurvey.id}/status`, {
      cookie: adminCookie, method: 'PUT', body: { status: 'open' }
    });
    assert.equal(reopenContinuousSurvey.response.status, 200);
    const openStudentCatalog = await request('/api/student/catalog', { cookie: studentCookie });
    const reopenedStudentSurvey = openStudentCatalog.data.surveys.find((item) =>
      item.id === continuousSurvey.id);
    assert.ok(reopenedStudentSurvey);
    assert.equal(reopenedStudentSurvey.is_open, true);
    const openLecturerSurveys = await request('/api/lecturer/surveys', {
      cookie: otherLecturerCookie
    });
    const reopenedLecturerSurvey = openLecturerSurveys.data.surveys.find((item) =>
      item.id === continuousSurvey.id);
    assert.ok(reopenedLecturerSurvey);
    assert.equal(reopenedLecturerSurvey.status, 'open');
    const eligibleSurvey = await request(`/api/surveys/${survey._id}`, { cookie: studentCookie });
    assert.equal(eligibleSurvey.response.status, 200);
    assert.equal(eligibleSurvey.data.survey.id, String(survey._id));
    assert.equal(eligibleSurvey.data.questions[0].id, String(question._id));
    assert.equal(eligibleSurvey.data.questions.find((item) => item.id === String(question._id)).required, false);
    assert.ok(eligibleSurvey.data.questions.some((item) => item.id === String(departmentQuestion._id)));
    assert.equal(eligibleSurvey.data.questions.some((item) =>
      item.id === String(otherDepartmentQuestion._id)), false);
    assert.ok(eligibleSurvey.data.questions.some((item) => item.id === String(lateGlobalQuestion._id)));
    assert.equal((await request(`/api/surveys/${survey._id}`, { cookie: outsiderCookie })).response.status, 404);
    const answers = eligibleSurvey.data.questions.map((item) => item.question_type === 'text'
      ? { questionId: item.id, responseText: 'Câu trả lời thử nghiệm.' }
      : { questionId: item.id, score: 4 });
    const otherDepartmentAnswer = await request(`/api/surveys/${survey._id}/submit`, {
      cookie: studentCookie, method: 'POST',
      body: {
        answers: [...answers, {
          questionId: String(otherDepartmentQuestion._id),
          responseText: 'Câu hỏi không thuộc khoa.'
        }]
      }
    });
    assert.equal(otherDepartmentAnswer.response.status, 400);
    const textQuestion = eligibleSurvey.data.questions.find((item) => item.question_type === 'text');
    const ratingQuestion = eligibleSurvey.data.questions.find((item) => item.question_type === 'likert');
    const wrongTextAnswerType = await request(`/api/surveys/${survey._id}/submit`, {
      cookie: studentCookie, method: 'POST',
      body: { answers: [{ questionId: textQuestion.id, score: 4 }, ...answers.filter((answer) => answer.questionId !== textQuestion.id)] }
    });
    assert.equal(wrongTextAnswerType.response.status, 400);
    const missingRequiredRating = await request(`/api/surveys/${survey._id}/submit`, {
      cookie: studentCookie, method: 'POST',
      body: { answers: answers.filter((answer) => answer.questionId !== ratingQuestion.id) }
    });
    assert.equal(missingRequiredRating.response.status, 400);
    const invalidEvaluation = await request(`/api/surveys/${survey._id}/submit`, {
      cookie: studentCookie, method: 'POST',
      body: { answers: [{ questionId: ratingQuestion.id, score: 6 }] }
    });
    assert.equal(invalidEvaluation.response.status, 400);
    const overlongWrittenAnswer = await request(`/api/surveys/${survey._id}/submit`, {
      cookie: studentCookie, method: 'POST',
      body: {
        answers: [
          { questionId: textQuestion.id, responseText: Array(201).fill('từ').join(' ') },
          ...answers.filter((answer) => answer.questionId !== textQuestion.id)
        ]
      }
    });
    assert.equal(overlongWrittenAnswer.response.status, 400);
    const deniedEvaluation = await request(`/api/surveys/${survey._id}/submit`, {
      cookie: outsiderCookie, method: 'POST', body: { answers }
    });
    assert.equal(deniedEvaluation.response.status, 403);

    const policy = await models.EvaluationPolicy.findOne({ key: 'global' }).lean();
    assert.ok(policy, 'evaluation policy must be initialized');
    for (let attempt = 0; attempt < policy.max_submissions; attempt += 1) {
      const result = await request(`/api/surveys/${survey._id}/submit`, {
        cookie: studentCookie, method: 'POST', body: { answers, feedback: `Attempt ${attempt + 1}` }
      });
      assert.equal(result.response.status, 201, JSON.stringify(result.data));
      assert.equal(result.data.attemptsUsed, attempt + 1);
      assert.equal(result.data.attemptsRemaining, policy.max_submissions - attempt - 1);
    }
    const blockedAttempt = await request(`/api/surveys/${survey._id}/submit`, {
      cookie: studentCookie, method: 'POST', body: { answers }
    });
    assert.equal(blockedAttempt.response.status, 409);
    assert.equal(await models.Evaluation.countDocuments({ survey_id: survey._id }), policy.max_submissions);
    const storedEvaluation = await models.Evaluation.findOne({ survey_id: survey._id }).lean();
    assert.equal(Object.hasOwn(storedEvaluation, 'student_id'), false);
    assert.equal(storedEvaluation.department, 'Integration');
    assert.equal(storedEvaluation.answers[0].response_text, 'Câu trả lời thử nghiệm.');
    assert.equal(storedEvaluation.answers[1].score, 4);
    assert.equal(await models.SubmissionRecord.countDocuments({
      survey_id: survey._id, student_id: student._id
    }), 1);

    const lecturerCourses = await request('/api/reports/courses', { cookie: lecturerCookie });
    assert.ok(lecturerCourses.data.courses.some((item) => item.id === String(course._id)));
    assert.equal(lecturerCourses.data.courses.some((item) => item.id === String(otherCourse._id)), false);
    const additionalCourseEvaluations = Array.from({ length: policy.min_report_responses }, () => ({
      survey_id: sharedCourseSurvey._id,
      assignment_id: sharedCourseAssignment._id,
      lecturer_id: otherLecturer._id,
      course_id: otherCourse._id,
      department: 'Integration',
      answers: [{
        question_id: ratingQuestion.id, text: ratingQuestion.text,
        question_type: 'likert', score: 3
      }]
    }));
    await models.Evaluation.create(additionalCourseEvaluations);
    await models.Evaluation.create({
      survey_id: sharedCourseSurvey._id,
      assignment_id: sharedCourseAssignment._id,
      lecturer_id: otherLecturer._id,
      course_id: otherCourse._id,
      department: 'Small Cohort',
      answers: [{
        question_id: ratingQuestion.id, text: ratingQuestion.text,
        question_type: 'likert', score: 4
      }]
    });
    const report = await request(`/api/reports?courseId=${course._id}`, { cookie: lecturerCookie });
    assert.equal(report.response.status, 200);
    const courseAverage = report.data.courseAverages.find((item) =>
      item.courseId === String(course._id) && item.studentDepartment === 'Integration');
    assert.ok(courseAverage);
    assert.equal(courseAverage.lecturerId, String(lecturer._id));
    assert.equal(courseAverage.lecturer, lecturer.full_name);
    assert.equal(courseAverage.responses, 1);
    assert.equal(courseAverage.anonymousResponses.length, courseAverage.responses);
    assert.equal(Object.hasOwn(courseAverage.anonymousResponses[0], 'id'), false);
    const originalScores = storedEvaluation.answers.filter((answer) => answer.score !== undefined)
      .map((answer) => Number(answer.score));
    const originalAverage = originalScores.reduce((total, score) => total + score, 0) / originalScores.length;
    assert.equal(courseAverage.average, Number(originalAverage.toFixed(2)));
    assert.ok(report.data.reports.some((item) => item.studentDepartment === 'Integration'));
    assert.equal(JSON.stringify(report.data).includes(student.email), false);
    assert.equal(JSON.stringify(report.data).includes(String(student._id)), false);
    const adminReport = await request(`/api/reports?courseId=${course._id}`, { cookie: adminCookie });
    assert.equal(adminReport.response.status, 200);
    assert.equal(adminReport.data.courseAverages, undefined);
    const adminSmallCohortReport = adminReport.data.reports.find((item) =>
      item.studentDepartment === 'Small Cohort');
    assert.ok(adminSmallCohortReport);
    assert.equal(adminSmallCohortReport.suppressed, false);
    assert.equal(adminSmallCohortReport.responses, 1);
    assert.equal(adminSmallCohortReport.questions[0].average, 4);
    const adminSmallCohortDetail = await request(
      `/api/reports?reportId=${encodeURIComponent(adminSmallCohortReport.id)}`,
      { cookie: adminCookie }
    );
    assert.equal(adminSmallCohortDetail.response.status, 200);
    assert.equal(adminSmallCohortDetail.data.reports.length, 1);
    assert.equal(adminSmallCohortDetail.data.reports[0].questions[0].average, 4);
    const selectedLecturerReport = await request(
      `/api/reports?lecturerId=${lecturer._id}&courseId=${course._id}`,
      { cookie: adminCookie }
    );
    assert.equal(selectedLecturerReport.response.status, 200);
    assert.ok(selectedLecturerReport.data.reports.every((item) => item.lecturer === lecturer.full_name));
    const selectedLecturerAverage = selectedLecturerReport.data.courseAverages.find((item) =>
      item.courseId === String(course._id) && item.studentDepartment === 'Integration');
    assert.ok(selectedLecturerAverage);
    assert.equal(selectedLecturerAverage.responses, 1);
    assert.equal(selectedLecturerAverage.average, Number(originalAverage.toFixed(2)));
    const selectedOtherLecturerReport = await request(
      `/api/reports?lecturerId=${otherLecturer._id}&courseId=${course._id}`,
      { cookie: adminCookie }
    );
    assert.equal(selectedOtherLecturerReport.response.status, 200);
    const otherLecturerAverage = selectedOtherLecturerReport.data.courseAverages.find((item) =>
      item.courseId === String(course._id) && item.studentDepartment === 'Integration');
    assert.ok(otherLecturerAverage);
    assert.equal(otherLecturerAverage.lecturerId, String(otherLecturer._id));
    assert.equal(otherLecturerAverage.responses, policy.min_report_responses);
    assert.equal(otherLecturerAverage.average, 3);
    const otherLecturerSmallCohort = selectedOtherLecturerReport.data.courseAverages.find((item) =>
      item.courseId === String(course._id) && item.studentDepartment === 'Small Cohort');
    assert.ok(otherLecturerSmallCohort);
    assert.equal(otherLecturerSmallCohort.lecturer, otherLecturer.full_name);
    assert.equal(otherLecturerSmallCohort.responses, 1);
    assert.equal(otherLecturerSmallCohort.average, 4);

    assert.equal((await request('/api/lecturer/analytics', { cookie: studentCookie })).response.status, 403);
    assert.equal((await request('/api/lecturer/analytics')).response.status, 401);
    const lecturerAssignments = await request('/api/lecturer/assignments', { cookie: lecturerCookie });
    assert.equal(lecturerAssignments.response.status, 200);
    assert.ok(lecturerAssignments.data.assignments.some((item) => item.assignmentId === String(assignment._id)));
    assert.equal(lecturerAssignments.data.assignments.some((item) => item.assignmentId === String(otherAssignment._id)), false);
    const lecturerSurveys = await request('/api/lecturer/surveys', { cookie: lecturerCookie });
    assert.ok(lecturerSurveys.data.surveys.some((item) => item.id === String(survey._id)));

    const lecturerAnalytics = await request(`/api/lecturer/analytics?courseId=${course._id}`, { cookie: lecturerCookie });
    assert.equal(lecturerAnalytics.response.status, 200, JSON.stringify(lecturerAnalytics.data));
    assert.equal(lecturerAnalytics.data.summary.courseCount, 1);
    assert.ok(lecturerAnalytics.data.periods.length >= 1);
    assert.equal(JSON.stringify(lecturerAnalytics.data).includes(student.email), false);
    assert.equal(JSON.stringify(lecturerAnalytics.data).includes(String(student._id)), false);
    const crossCourseAnalytics = await request(`/api/lecturer/analytics?courseId=${otherCourse._id}`, { cookie: lecturerCookie });
    assert.equal(crossCourseAnalytics.response.status, 404);

    const lecturerProfile = await request('/api/lecturer/profile', { cookie: lecturerCookie });
    assert.equal(lecturerProfile.response.status, 200);
    assert.equal(lecturerProfile.data.profile.department, 'Integration');
    assert.equal(lecturerProfile.data.profile.studentId, '');
    assert.equal((await request('/api/lecturer/profile', { cookie: studentCookie })).response.status, 403);
    const invalidLecturerProfileUpdate = await request('/api/lecturer/profile', {
      cookie: lecturerCookie, method: 'PATCH',
      body: { full_name: 'Changed Lecturer', phone_number: '', github_url: '', role: 'admin' }
    });
    assert.equal(invalidLecturerProfileUpdate.response.status, 400);
    const lecturerProfileUpdate = await request('/api/lecturer/profile', {
      cookie: lecturerCookie, method: 'PATCH',
      body: { full_name: 'Updated Integration Lecturer', phone_number: '', github_url: '' }
    });
    assert.equal(lecturerProfileUpdate.response.status, 200);
    assert.equal(lecturerProfileUpdate.data.profile.department, 'Integration');
    assert.equal((await models.Lecturer.findById(lecturer._id).lean()).full_name, 'Updated Integration Lecturer');
    const sharp = require('sharp');
    const avatarData = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#447799' }
    }).png().toBuffer();
    const avatarForm = new FormData();
    avatarForm.append('avatar', new Blob([avatarData], { type: 'image/png' }), 'untrusted.png');
    const avatarUpload = await fetch(`${baseUrl}/api/lecturer/profile/avatar`, {
      method: 'POST', headers: { Cookie: lecturerCookie }, body: avatarForm
    });
    const avatarResult = await avatarUpload.json();
    assert.equal(avatarUpload.status, 201, JSON.stringify(avatarResult));
    assert.equal(avatarResult.avatarUrl, '/api/lecturer/profile/avatar');
    const storedAvatar = await fetch(`${baseUrl}${avatarResult.avatarUrl}`, {
      headers: { Cookie: lecturerCookie }
    });
    assert.equal(storedAvatar.status, 200);
    assert.match(storedAvatar.headers.get('content-type'), /image\/webp/);
    const avatarDelete = await request('/api/lecturer/profile/avatar', {
      cookie: lecturerCookie, method: 'DELETE'
    });
    assert.equal(avatarDelete.response.status, 200);

    const additionalQuestion = await request('/api/lecturer/questions', {
      cookie: lecturerCookie, method: 'POST',
      body: {
        assignmentId: String(assignment._id), text: `Lecturer question ${token}`,
        description: 'Integration question'
      }
    });
    assert.equal(additionalQuestion.response.status, 201, JSON.stringify(additionalQuestion.data));
    created.lecturerQuestions.push(additionalQuestion.data.question.id);
    const lecturerQuestionUpdate = await request(
      `/api/lecturer/questions/${additionalQuestion.data.question.id}`,
      {
        cookie: lecturerCookie, method: 'PUT',
        body: {
          text: `Updated lecturer question ${token}`,
          description: 'Updated integration question'
        }
      }
    );
    assert.equal(lecturerQuestionUpdate.response.status, 200, JSON.stringify(lecturerQuestionUpdate.data));
    const adminManagedQuestion = await models.LecturerQuestion.create({
      lecturer_id: otherLecturer._id,
      assignment_id: otherAssignment._id,
      text: `Admin managed lecturer question ${token}`,
      category: 'Admin managed',
      is_active: true
    });
    created.lecturerQuestions.push(adminManagedQuestion._id);
    const adminLecturerQuestions = await request('/api/admin/lecturer-questions', { cookie: adminCookie });
    assert.ok(adminLecturerQuestions.data.items.some((item) => item.id === String(adminManagedQuestion._id)));
    const adminQuestionUpdate = await request(
      `/api/admin/lecturer-questions/${adminManagedQuestion._id}`,
      {
        cookie: adminCookie, method: 'PUT',
        body: {
          text: `Admin updated lecturer question ${token}`,
          description: 'Changed by administrator',
          is_active: true
        }
      }
    );
    assert.equal(adminQuestionUpdate.response.status, 200, JSON.stringify(adminQuestionUpdate.data));
    const adminQuestionDelete = await request(
      `/api/admin/lecturer-questions/${adminManagedQuestion._id}`,
      { cookie: adminCookie, method: 'DELETE' }
    );
    assert.equal(adminQuestionDelete.response.status, 200, JSON.stringify(adminQuestionDelete.data));
    const listedQuestions = await request(`/api/lecturer/questions?courseId=${course._id}`, { cookie: lecturerCookie });
    assert.equal(listedQuestions.response.status, 200);
    assert.ok(listedQuestions.data.questions.some((item) => item.id === additionalQuestion.data.question.id));
    const forbiddenQuestionUpdate = await request(
      `/api/lecturer/questions/${additionalQuestion.data.question.id}/status`,
      { cookie: await login(otherLecturerUser.email), method: 'PATCH', body: { active: false } }
    );
    assert.equal(forbiddenQuestionUpdate.response.status, 404);
    const questionDeactivation = await request(
      `/api/lecturer/questions/${additionalQuestion.data.question.id}/status`,
      { cookie: lecturerCookie, method: 'PATCH', body: { active: false } }
    );
    assert.equal(questionDeactivation.response.status, 200);
    const draftSurvey = await models.SurveyPeriod.create({
      assignment_id: assignment._id,
      title: `Draft integration survey ${token}`,
      starts_at: new Date(Date.now() + 60 * 60_000),
      ends_at: new Date(Date.now() + 2 * 60 * 60_000),
      status: 'draft',
      questions: [{ question_id: question._id, position: 1 }]
    });
    created.surveys.push(draftSurvey._id);
    const scopedQuestion = await request('/api/lecturer/questions', {
      cookie: lecturerCookie, method: 'POST',
      body: {
        assignmentId: String(assignment._id),
        surveyId: String(draftSurvey._id),
        text: `Required lecturer survey question ${token}`
      }
    });
    assert.equal(scopedQuestion.response.status, 201, JSON.stringify(scopedQuestion.data));
    created.lecturerQuestions.push(scopedQuestion.data.question.id);
    draftSurvey.status = 'open';
    draftSurvey.starts_at = new Date(Date.now() - 60_000);
    await draftSurvey.save();
    const surveyWithAdditional = await request(`/api/surveys/${draftSurvey._id}`, { cookie: studentCookie });
    assert.equal(surveyWithAdditional.response.status, 200, JSON.stringify(surveyWithAdditional.data));
    assert.ok(surveyWithAdditional.data.questions.some((item) =>
      item.id === scopedQuestion.data.question.id && item.required));
    const changingQuestionDuringSurvey = await request(
      `/api/lecturer/questions/${scopedQuestion.data.question.id}/status`,
      { cookie: lecturerCookie, method: 'PATCH', body: { active: false } }
    );
    assert.equal(changingQuestionDuringSurvey.response.status, 409);
    const missingRequiredQuestion = await request(`/api/surveys/${draftSurvey._id}/submit`, {
      cookie: studentCookie, method: 'POST', body: { answers }
    });
    assert.equal(missingRequiredQuestion.response.status, 400);

    const invalidChange = await request('/api/auth/change-password', {
      cookie: studentCookie, method: 'POST',
      body: { currentPassword: 'wrong-password', newPassword: `New-${token}-secure`, confirmPassword: `New-${token}-secure` }
    });
    assert.equal(invalidChange.response.status, 400);
    const shortPassword = await request('/api/auth/change-password', {
      cookie: studentCookie, method: 'POST',
      body: { currentPassword: password, newPassword: 'short', confirmPassword: 'short' }
    });
    assert.equal(shortPassword.response.status, 400);
    const adminPasswordChange = await request('/api/auth/change-password', {
      cookie: adminCookie, method: 'POST',
      body: { currentPassword: password, newPassword: 'NewTrial8!Secure', confirmPassword: 'NewTrial8!Secure' }
    });
    assert.equal(adminPasswordChange.response.status, 403);
    const changedPassword = 'NewTrial8!Secure';
    const passwordChange = await request('/api/auth/change-password', {
      cookie: studentCookie, method: 'POST',
      body: { currentPassword: password, newPassword: changedPassword, confirmPassword: changedPassword }
    });
    assert.equal(passwordChange.response.status, 200, JSON.stringify(passwordChange.data));
    assert.equal((await request('/api/auth/me', { cookie: studentCookie })).response.status, 401);
    const newStudentCookie = await login(student.email, changedPassword);
    assert.equal((await request('/api/auth/me', { cookie: newStudentCookie })).response.status, 200);
    const storedStudent = await models.User.findById(student._id).select('+password_hash').lean();
    assert.equal(await bcrypt.compare(changedPassword, storedStudent.password_hash), true);

    const changedLecturerPassword = 'Lecturer8!New';
    const lecturerPasswordChange = await request('/api/auth/change-password', {
      cookie: lecturerCookie, method: 'POST',
      body: {
        currentPassword: password,
        newPassword: changedLecturerPassword,
        confirmPassword: changedLecturerPassword
      }
    });
    assert.equal(lecturerPasswordChange.response.status, 200, JSON.stringify(lecturerPasswordChange.data));
    assert.equal((await request('/api/auth/me', { cookie: lecturerCookie })).response.status, 401);
    const newLecturerCookie = await login(lecturerUser.email, changedLecturerPassword);
    assert.equal((await request('/api/auth/me', { cookie: newLecturerCookie })).response.status, 200);
  } finally {
    await cleanup();
  }
});
