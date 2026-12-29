require('dotenv').config();

const { randomBytes } = require('node:crypto');
const fs = require('fs/promises');
const path = require('path');
const { getPool, closePool } = require('../config/mysql');

const initialVersion = '001-initial-schema';
const departmentVersion = '002-user-department';
const questionTypeVersion = '003-survey-question-type';
const accountIdVersion = '004-nine-digit-account-ids';
const singleClassEnrollmentVersion = '005-single-class-per-student';
const institutionalCodeVersion = '006-role-institutional-codes';
const surveyQuestionDepartmentVersion = '007-survey-question-department';
const continuousSurveyVersion = '008-continuous-student-surveys';
const evaluationDepartmentVersion = '009-evaluation-student-department';
const lecturerOwnedCoursesVersion = '010-lecturer-owned-courses';
const curriculumQuestionsVersion = '011-curriculum-and-course-questions';
const tvuInformationTechnologyCoursesVersion = '012-tvu-information-technology-courses';
const tvuCatalogAndCourseQuestionBankVersion = '013-tvu-catalog-and-course-question-bank';
const tvuCourseQuestionSetsVersion = '014-tvu-course-question-sets';
const courseSurveyScheduleVersion = '015-course-survey-schedule';
const singleMajorPerCourseVersion = '016-single-major-per-course';
const studentResponseArchiveVersion = '017-student-response-archive';
const surveyQuestionSetVersion = '018-survey-question-set';
const passwordRequestVersion = '019-password-requests';
const avatarStorageDirectory = path.resolve(
  process.env.AVATAR_STORAGE_DIR || path.join(__dirname, '..', '..', 'uploads', 'avatars')
);

async function migrate() {
  const pool = getPool();
  const schema = await fs.readFile(path.join(__dirname, '..', '..', 'database', 'mysql-schema.sql'), 'utf8');
  const connection = await pool.getConnection();
  try {
    await connection.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(100) NOT NULL PRIMARY KEY,
        applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    );
    let applied = false;
    const [passwordRequestRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [passwordRequestVersion]
    );
    if (!passwordRequestRows.length) {
      await connection.query(
        `CREATE TABLE IF NOT EXISTS password_requests (
          id CHAR(24) NOT NULL PRIMARY KEY,
          email VARCHAR(255) NOT NULL,
          purpose ENUM('recover', 'change') NOT NULL,
          requested_password_encrypted VARCHAR(1000) NULL,
          status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
          user_id CHAR(24) NULL,
          reviewed_by CHAR(24) NULL,
          reviewed_at DATETIME(3) NULL,
          created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
          INDEX idx_password_requests_status_created (status, created_at),
          INDEX idx_password_requests_email (email),
          CONSTRAINT fk_password_requests_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
          CONSTRAINT fk_password_requests_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
      );
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [passwordRequestVersion]
      );
      applied = true;
    }
    const [initialRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [initialVersion]
    );
    if (!initialRows.length) {
      const statements = schema.split(/;\s*(?:\r?\n|$)/).map((statement) => statement.trim()).filter(Boolean);
      for (const statement of statements) await connection.query(statement);
      await connection.execute('INSERT INTO schema_migrations (version) VALUES (?)', [initialVersion]);
      applied = true;
    }
    const [surveyQuestionSetRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [surveyQuestionSetVersion]
    );
    if (!surveyQuestionSetRows.length) {
      const [columns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'survey_periods'
           AND COLUMN_NAME = 'question_set_id'`
      );
      if (!columns.length) {
        await connection.query(
          'ALTER TABLE survey_periods ADD COLUMN question_set_id CHAR(24) NULL AFTER assignment_id'
        );
      }
      const [constraints] = await connection.execute(
        `SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS
         WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'survey_periods'
           AND CONSTRAINT_NAME = 'fk_surveys_question_set'`
      );
      if (!constraints.length) {
        await connection.query(
          `ALTER TABLE survey_periods ADD CONSTRAINT fk_surveys_question_set
           FOREIGN KEY (question_set_id) REFERENCES question_sets(id) ON DELETE RESTRICT`
        );
      }
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [surveyQuestionSetVersion]
      );
      applied = true;
    }

    const [departmentRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [departmentVersion]
    );
    if (!departmentRows.length) {
      const [columns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'department'`
      );
      if (!columns.length) {
        await connection.query(
          "ALTER TABLE users ADD COLUMN department VARCHAR(150) NOT NULL DEFAULT '' AFTER lecturer_id"
        );
      }
      await connection.query(
        `UPDATE users AS user_account
         INNER JOIN lecturers AS lecturer_profile ON lecturer_profile.id = user_account.lecturer_id
         SET user_account.department = lecturer_profile.department
         WHERE user_account.role = 'lecturer' AND user_account.department = ''`
      );
      await connection.execute('INSERT INTO schema_migrations (version) VALUES (?)', [departmentVersion]);
      applied = true;
    }

    const [questionTypeRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [questionTypeVersion]
    );
    if (!questionTypeRows.length) {
      const [columns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'survey_questions' AND COLUMN_NAME = 'question_type'`
      );
      if (!columns.length) {
        await connection.query(
          "ALTER TABLE survey_questions ADD COLUMN question_type ENUM('likert', 'text') NOT NULL DEFAULT 'likert' AFTER category"
        );
      }
      await connection.execute('INSERT INTO schema_migrations (version) VALUES (?)', [questionTypeVersion]);
      applied = true;
    }

    await connection.query(
      `CREATE TABLE IF NOT EXISTS account_id_sequence (
        id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
        next_value INT UNSIGNED NOT NULL DEFAULT 0,
        CONSTRAINT chk_account_id_sequence CHECK (next_value <= 999999999)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    );
    await connection.execute(
      'INSERT IGNORE INTO account_id_sequence (id, next_value) VALUES (1, 0)'
    );
    const [accountIdRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [accountIdVersion]
    );
    if (!accountIdRows.length) {
      const [users] = await connection.query(
        'SELECT id, role, avatar_filename FROM users ORDER BY created_at ASC, id ASC'
      );
      if (users.length > 999999999) {
        throw new Error('Không thể cấp ID 9 chữ số: số tài khoản hiện có vượt quá 999.999.999.');
      }

      const mapping = users.map((user, index) => ({
        oldId: user.id,
        temporaryId: `legacy${String(index + 1).padStart(18, '0')}`,
        newId: String(index + 1).padStart(9, '0'),
        oldAvatarFilename: user.avatar_filename || '',
        newAvatarFilename: migratedAvatarFilename(user, String(index + 1).padStart(9, '0'))
      }));
      await connection.query('SET FOREIGN_KEY_CHECKS = 0');
      const movedAvatars = [];
      try {
        await connection.beginTransaction();
        for (const { oldAvatarFilename, newAvatarFilename } of mapping) {
          if (!oldAvatarFilename || oldAvatarFilename === newAvatarFilename) continue;
          const source = path.join(avatarStorageDirectory, oldAvatarFilename);
          const destination = path.join(avatarStorageDirectory, newAvatarFilename);
          try {
            await fs.lstat(destination);
            throw new Error(`Tệp ảnh đại diện đích đã tồn tại: ${newAvatarFilename}`);
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
          try {
            await fs.rename(source, destination);
            movedAvatars.push({ source, destination });
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
        for (const { oldId, temporaryId } of mapping) {
          await connection.execute('UPDATE users SET id = ? WHERE id = ?', [temporaryId, oldId]);
        }
        for (const { oldId, newId } of mapping) {
          for (const [table, column] of [
            ['enrollments', 'student_id'],
            ['submission_eligibility', 'student_id'],
            ['submission_records', 'student_id'],
            ['password_recovery_challenges', 'user_id']
          ]) {
            await connection.execute(
              `UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`${column}\` = ?`,
              [newId, oldId]
            );
          }
        }
        for (const { temporaryId, newId, newAvatarFilename } of mapping) {
          await connection.execute(
            'UPDATE users SET id = ?, avatar_filename = ? WHERE id = ?',
            [newId, newAvatarFilename, temporaryId]
          );
        }
        await connection.execute(
          'UPDATE account_id_sequence SET next_value = ? WHERE id = 1',
          [users.length]
        );
        await connection.execute('INSERT INTO schema_migrations (version) VALUES (?)', [accountIdVersion]);
        await connection.commit();
        applied = true;
      } catch (error) {
        await connection.rollback();
        for (const { source, destination } of movedAvatars.reverse()) {
          try {
            await fs.rename(destination, source);
          } catch (restoreError) {
            if (restoreError.code !== 'ENOENT') {
              error.avatarRestoreError = restoreError;
            }
          }
        }
        throw error;
      } finally {
        await connection.query('SET FOREIGN_KEY_CHECKS = 1');
      }
    }
    await connection.query(
      `UPDATE account_id_sequence
       SET next_value = GREATEST(
         next_value,
         COALESCE((SELECT MAX(CAST(id AS UNSIGNED)) FROM users), 0)
       )
       WHERE id = 1`
    );
    const [accountIdConstraints] = await connection.execute(
      `SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
         AND CONSTRAINT_NAME = 'chk_users_account_id' AND CONSTRAINT_TYPE = 'CHECK'`
    );
    if (!accountIdConstraints.length) {
      await connection.query(
        `ALTER TABLE users ADD CONSTRAINT chk_users_account_id
         CHECK (
           CHAR_LENGTH(TRIM(id)) = 9 AND TRIM(id) REGEXP '^[0-9]{9}$'
           AND TRIM(id) <> '000000000'
         )`
      );
      applied = true;
    }
    const [singleClassRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [singleClassEnrollmentVersion]
    );
    if (!singleClassRows.length) {
      const [duplicates] = await connection.query(
        `SELECT student_id FROM enrollments
         GROUP BY student_id HAVING COUNT(*) > 1 LIMIT 1`
      );
      if (duplicates.length) {
        throw new Error(
          'Cannot enforce one class per student: duplicate enrollments exist. Reconcile them before retrying.'
        );
      }
      const [indexes] = await connection.execute(
        `SELECT INDEX_NAME FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'enrollments'
           AND INDEX_NAME = 'uq_enrollment_student'`
      );
      if (!indexes.length) {
        await connection.query(
          'ALTER TABLE enrollments ADD UNIQUE KEY uq_enrollment_student (student_id)'
        );
      }
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [singleClassEnrollmentVersion]
      );
      applied = true;
    }
    const [institutionalCodeRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [institutionalCodeVersion]
    );
    if (!institutionalCodeRows.length) {
      const [columns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
           AND COLUMN_NAME = 'institutional_code'`
      );
      if (!columns.length) {
        await connection.query(
          'ALTER TABLE users ADD COLUMN institutional_code VARCHAR(20) NULL AFTER role'
        );
      }
      await connection.query(
        `UPDATE users
         SET institutional_code = SUBSTRING_INDEX(email, '@', 1)
         WHERE role = 'student' AND institutional_code IS NULL
           AND SUBSTRING_INDEX(email, '@', 1) REGEXP '^[0-9]{6,20}$'`
      );
      const [duplicates] = await connection.query(
        `SELECT role, institutional_code FROM users
         WHERE institutional_code IS NOT NULL
         GROUP BY role, institutional_code HAVING COUNT(*) > 1 LIMIT 1`
      );
      if (duplicates.length) {
        throw new Error(
          'Cannot enforce unique institutional codes: duplicate role/code values exist. Reconcile them before retrying.'
        );
      }
      const [indexes] = await connection.execute(
        `SELECT INDEX_NAME FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
           AND INDEX_NAME = 'uq_users_role_institutional_code'`
      );
      if (!indexes.length) {
        await connection.query(
          'ALTER TABLE users ADD UNIQUE KEY uq_users_role_institutional_code (role, institutional_code)'
        );
      }
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [institutionalCodeVersion]
      );
      applied = true;
    }
    const [surveyQuestionDepartmentRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [surveyQuestionDepartmentVersion]
    );
    if (!surveyQuestionDepartmentRows.length) {
      const [columns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'survey_questions'
           AND COLUMN_NAME = 'department'`
      );
      if (!columns.length) {
        await connection.query(
          "ALTER TABLE survey_questions ADD COLUMN department VARCHAR(150) NOT NULL DEFAULT '' AFTER category"
        );
      }
      const [indexes] = await connection.execute(
        `SELECT INDEX_NAME FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'survey_questions'
           AND INDEX_NAME = 'idx_survey_questions_department_active'`
      );
      if (!indexes.length) {
        await connection.query(
          'ALTER TABLE survey_questions ADD INDEX idx_survey_questions_department_active (department, is_active)'
        );
      }
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [surveyQuestionDepartmentVersion]
      );
      applied = true;
    }
    const [continuousSurveyRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [continuousSurveyVersion]
    );
    if (!continuousSurveyRows.length) {
      const [columns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'survey_periods'
           AND COLUMN_NAME = 'continuous_assignment_id'`
      );
      if (!columns.length) {
        await connection.query(
          'ALTER TABLE survey_periods ADD COLUMN continuous_assignment_id CHAR(24) NULL AFTER assignment_id'
        );
      }
      const [indexes] = await connection.execute(
        `SELECT INDEX_NAME FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'survey_periods'
           AND INDEX_NAME = 'uq_surveys_continuous_assignment'`
      );
      if (!indexes.length) {
        await connection.query(
          'ALTER TABLE survey_periods ADD UNIQUE KEY uq_surveys_continuous_assignment (continuous_assignment_id)'
        );
      }
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [continuousSurveyVersion]
      );
      applied = true;
    }
    const [evaluationDepartmentRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [evaluationDepartmentVersion]
    );
    if (!evaluationDepartmentRows.length) {
      const [columns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'evaluations'
           AND COLUMN_NAME = 'department'`
      );
      if (!columns.length) {
        await connection.query(
          "ALTER TABLE evaluations ADD COLUMN department VARCHAR(150) NOT NULL DEFAULT '' AFTER course_id"
        );
      }
      const [indexes] = await connection.execute(
        `SELECT INDEX_NAME FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'evaluations'
           AND INDEX_NAME = 'idx_evaluations_course_department_created'`
      );
      if (!indexes.length) {
        await connection.query(
          'ALTER TABLE evaluations ADD INDEX idx_evaluations_course_department_created (course_id, department, created_at)'
        );
      }
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [evaluationDepartmentVersion]
      );
      applied = true;
    }
    const [lecturerOwnedCourseRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [lecturerOwnedCoursesVersion]
    );
    if (!lecturerOwnedCourseRows.length) {
      const [courseColumns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'courses'
           AND COLUMN_NAME = 'lecturer_id'`
      );
      if (!courseColumns.length) {
        await connection.query('ALTER TABLE courses ADD COLUMN lecturer_id CHAR(24) NULL AFTER id');
      }

      const [courseIndexes] = await connection.execute(
        `SELECT INDEX_NAME, COLUMN_NAME, SEQ_IN_INDEX, NON_UNIQUE
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'courses'`
      );
      const indexColumns = new Map();
      courseIndexes.forEach((index) => {
        if (!indexColumns.has(index.INDEX_NAME)) {
          indexColumns.set(index.INDEX_NAME, { columns: [], nonUnique: index.NON_UNIQUE });
        }
        indexColumns.get(index.INDEX_NAME).columns[index.SEQ_IN_INDEX - 1] = index.COLUMN_NAME;
      });
      for (const [name, index] of indexColumns) {
        if (!index.nonUnique && index.columns.length === 1 && index.columns[0] === 'code') {
          await connection.query(`ALTER TABLE courses DROP INDEX \`${name.replace(/`/g, '``')}\``);
        }
      }

      await connection.beginTransaction();
      try {
        const [assignedCourses] = await connection.query(
          `SELECT c.id, c.lecturer_id, c.code, c.title, c.description, c.created_at, c.updated_at,
                  ta.lecturer_id AS assigned_lecturer_id
           FROM courses c
           LEFT JOIN teaching_assignments ta ON ta.course_id = c.id
           ORDER BY c.id, ta.lecturer_id`
        );
        const coursesById = new Map();
        assignedCourses.forEach((row) => {
          if (!coursesById.has(row.id)) {
            coursesById.set(row.id, { course: row, lecturerIds: new Set() });
          }
          if (row.assigned_lecturer_id) coursesById.get(row.id).lecturerIds.add(row.assigned_lecturer_id);
        });

        for (const { course, lecturerIds } of coursesById.values()) {
          if (!lecturerIds.size) continue;
          const assignedIds = [...lecturerIds];
          const ownerId = assignedIds.includes(course.lecturer_id) ? course.lecturer_id : assignedIds[0];
          await connection.execute('UPDATE courses SET lecturer_id = ? WHERE id = ?', [ownerId, course.id]);

          for (const lecturerId of assignedIds) {
            if (lecturerId === ownerId) continue;
            const [existingCopies] = await connection.execute(
              'SELECT id FROM courses WHERE code = ? AND lecturer_id = ? AND id <> ? LIMIT 1',
              [course.code, lecturerId, course.id]
            );
            let copyId = existingCopies[0]?.id;
            if (!copyId) {
              copyId = randomBytes(12).toString('hex');
              await connection.execute(
                `INSERT INTO courses (id, lecturer_id, code, title, description, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [copyId, lecturerId, course.code, course.title, course.description, course.created_at, course.updated_at]
              );
            }
            await connection.execute(
              'UPDATE teaching_assignments SET course_id = ? WHERE course_id = ? AND lecturer_id = ?',
              [copyId, course.id, lecturerId]
            );
            await connection.execute(
              'UPDATE evaluations SET course_id = ? WHERE course_id = ? AND lecturer_id = ?',
              [copyId, course.id, lecturerId]
            );
          }
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      }

      const [courseLecturerForeignKeys] = await connection.execute(
        `SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
         WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'courses'
           AND CONSTRAINT_NAME = 'fk_courses_lecturer' AND CONSTRAINT_TYPE = 'FOREIGN KEY'`
      );
      if (!courseLecturerForeignKeys.length) {
        await connection.query(
          'ALTER TABLE courses ADD CONSTRAINT fk_courses_lecturer FOREIGN KEY (lecturer_id) REFERENCES lecturers(id) ON DELETE RESTRICT'
        );
      }
      const [courseOwnershipIndexes] = await connection.execute(
        `SELECT INDEX_NAME FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'courses'
           AND INDEX_NAME = 'uq_courses_code_lecturer'`
      );
      if (!courseOwnershipIndexes.length) {
        await connection.query(
          'ALTER TABLE courses ADD UNIQUE KEY uq_courses_code_lecturer (code, lecturer_id)'
        );
      }
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [lecturerOwnedCoursesVersion]
      );
      applied = true;
    }

    const [curriculumQuestionsRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [curriculumQuestionsVersion]
    );
    if (!curriculumQuestionsRows.length) {
      for (const statement of [
        `CREATE TABLE IF NOT EXISTS majors (
          id CHAR(24) NOT NULL PRIMARY KEY,
          code VARCHAR(30) NOT NULL UNIQUE,
          title VARCHAR(150) NOT NULL,
          faculty VARCHAR(150) NOT NULL DEFAULT '',
          description VARCHAR(2000) NOT NULL DEFAULT '',
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
          INDEX idx_majors_active_title (is_active, title)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        `CREATE TABLE IF NOT EXISTS course_majors (
          course_id CHAR(24) NOT NULL,
          major_id CHAR(24) NOT NULL,
          created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          PRIMARY KEY (course_id, major_id),
          INDEX idx_course_majors_major (major_id),
          CONSTRAINT fk_course_majors_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT,
          CONSTRAINT fk_course_majors_major FOREIGN KEY (major_id) REFERENCES majors(id) ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        `CREATE TABLE IF NOT EXISTS course_questions (
          id CHAR(24) NOT NULL PRIMARY KEY,
          course_id CHAR(24) NOT NULL,
          text VARCHAR(1000) NOT NULL,
          description VARCHAR(500) NOT NULL DEFAULT '',
          category VARCHAR(100) NOT NULL DEFAULT '',
          question_type ENUM('likert', 'text') NOT NULL DEFAULT 'likert',
          is_required BOOLEAN NOT NULL DEFAULT TRUE,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
          INDEX idx_course_questions_course_active (course_id, is_active),
          CONSTRAINT fk_course_questions_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
      ]) await connection.query(statement);
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [curriculumQuestionsVersion]
      );
      applied = true;
    }
    const [tvuInformationTechnologyCourseRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [tvuInformationTechnologyCoursesVersion]
    );
    if (!tvuInformationTechnologyCourseRows.length) {
      const catalogPath = path.join(
        __dirname, '..', '..', 'database', 'tvu-information-technology-courses.json'
      );
      const courses = JSON.parse(await fs.readFile(catalogPath, 'utf8'));
      if (!Array.isArray(courses) || !courses.length ||
          courses.some((course) => !course.code || !course.title)) {
        throw new Error('The bundled TVU IT course catalog is invalid.');
      }

      await connection.beginTransaction();
      try {
        await connection.execute(
          `INSERT INTO majors (id, code, title, faculty, description, is_active)
           VALUES (?, ?, ?, ?, '', TRUE)
           ON DUPLICATE KEY UPDATE title = VALUES(title), faculty = VALUES(faculty)`,
          [
            randomBytes(12).toString('hex'),
            '7480201',
            'Công nghệ thông tin',
            'KỸ THUẬT VÀ CÔNG NGHỆ'
          ]
        );
        const [majors] = await connection.execute(
          'SELECT id FROM majors WHERE code = ? FOR UPDATE',
          ['7480201']
        );
        if (!majors.length) throw new Error('Could not create the TVU IT major.');

        const codes = courses.map((course) => course.code);
        const placeholders = codes.map(() => '?').join(', ');
        const [existingCourses] = await connection.execute(
          `SELECT id, code FROM courses WHERE code IN (${placeholders}) FOR UPDATE`,
          codes
        );
        const existingCodes = new Set(existingCourses.map((course) => course.code));
        const newCourses = courses.filter((course) => !existingCodes.has(course.code));
        if (newCourses.length) {
          await connection.query(
            'INSERT INTO courses (id, lecturer_id, code, title, description) VALUES ?',
            [newCourses.map((course) => [
              randomBytes(12).toString('hex'), null, course.code, course.title, ''
            ])]
          );
        }

        await connection.execute(
          `UPDATE courses SET title = CASE code ${courses
            .map(() => 'WHEN ? THEN ?').join(' ')} ELSE title END
           WHERE code IN (${placeholders})`,
          [...courses.flatMap((course) => [course.code, course.title]), ...codes]
        );
        const [allCourses] = await connection.execute(
          `SELECT id, code FROM courses WHERE code IN (${placeholders})`,
          codes
        );
        const idsByCode = new Map();
        allCourses.forEach((course) => {
          if (!idsByCode.has(course.code)) idsByCode.set(course.code, []);
          idsByCode.get(course.code).push(course.id);
        });
        const associations = courses.flatMap((course) =>
          (idsByCode.get(course.code) || []).map((courseId) => [courseId, majors[0].id])
        );
        await connection.query(
          'INSERT IGNORE INTO course_majors (course_id, major_id) VALUES ?',
          [associations]
        );
        await connection.execute(
          'INSERT INTO schema_migrations (version) VALUES (?)',
          [tvuInformationTechnologyCoursesVersion]
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      }
      applied = true;
    }
    const [tvuCatalogAndQuestionBankRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [tvuCatalogAndCourseQuestionBankVersion]
    );
    if (!tvuCatalogAndQuestionBankRows.length) {
      const majorsPath = path.join(__dirname, '..', '..', 'database', 'tvu-undergraduate-majors.json');
      const questionBankPath = path.join(__dirname, '..', '..', 'database', 'tvu-course-question-bank.json');
      const majors = JSON.parse(await fs.readFile(majorsPath, 'utf8'));
      const questionBank = JSON.parse(await fs.readFile(questionBankPath, 'utf8'));
      if (!Array.isArray(majors) || majors.length !== 54 ||
          majors.some((major) => !major.title || !major.faculty ||
            (major.code !== null && !/^\d{7}$/.test(major.code))) ||
          new Set(majors.filter((major) => major.code).map((major) => major.code)).size !==
            majors.filter((major) => major.code).length) {
        throw new Error('The bundled TVU undergraduate major catalog is invalid.');
      }
      if (!Array.isArray(questionBank) || questionBank.length !== 9 ||
          questionBank.some((question) => !question.text || !question.category)) {
        throw new Error('The bundled course question bank is invalid.');
      }

      const [majorCodeColumn] = await connection.execute(
        `SELECT IS_NULLABLE FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'majors' AND COLUMN_NAME = 'code'`
      );
      if (majorCodeColumn[0]?.IS_NULLABLE === 'NO') {
        await connection.query('ALTER TABLE majors MODIFY COLUMN code VARCHAR(30) NULL');
      }
      await connection.query(
        `CREATE TABLE IF NOT EXISTS question_bank (
          id CHAR(24) NOT NULL PRIMARY KEY,
          text VARCHAR(1000) NOT NULL,
          description VARCHAR(500) NOT NULL DEFAULT '',
          category VARCHAR(100) NOT NULL DEFAULT '',
          question_type ENUM('likert', 'text') NOT NULL DEFAULT 'likert',
          is_required BOOLEAN NOT NULL DEFAULT TRUE,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
          INDEX idx_question_bank_active_category (is_active, category)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
      );
      const [bankQuestionColumn] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'course_questions'
           AND COLUMN_NAME = 'bank_question_id'`
      );
      if (!bankQuestionColumn.length) {
        await connection.query(
          'ALTER TABLE course_questions ADD COLUMN bank_question_id CHAR(24) NULL AFTER course_id'
        );
      }
      const [bankQuestionIndexes] = await connection.execute(
        `SELECT INDEX_NAME FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'course_questions'
           AND INDEX_NAME = 'uq_course_questions_bank'`
      );
      if (!bankQuestionIndexes.length) {
        await connection.query(
          'ALTER TABLE course_questions ADD UNIQUE KEY uq_course_questions_bank (course_id, bank_question_id)'
        );
      }
      const [bankQuestionForeignKeys] = await connection.execute(
        `SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
         WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'course_questions'
           AND CONSTRAINT_NAME = 'fk_course_questions_bank' AND CONSTRAINT_TYPE = 'FOREIGN KEY'`
      );
      if (!bankQuestionForeignKeys.length) {
        await connection.query(
          `ALTER TABLE course_questions ADD CONSTRAINT fk_course_questions_bank
           FOREIGN KEY (bank_question_id) REFERENCES question_bank(id) ON DELETE RESTRICT`
        );
      }

      await connection.beginTransaction();
      try {
        const codedMajors = majors.filter((major) => major.code);
        await connection.query(
          `INSERT INTO majors (id, code, title, faculty, description, is_active)
           VALUES ?
           ON DUPLICATE KEY UPDATE title = VALUES(title), faculty = VALUES(faculty),
             is_active = VALUES(is_active)`,
          [codedMajors.map((major) => [
            randomBytes(12).toString('hex'), major.code, major.title,
            major.faculty, '', major.is_active
          ])]
        );
        for (const major of majors.filter((item) => !item.code)) {
          const [existing] = await connection.execute(
            'SELECT id FROM majors WHERE code IS NULL AND title = ? LIMIT 1 FOR UPDATE',
            [major.title]
          );
          if (existing.length) {
            await connection.execute(
              'UPDATE majors SET faculty = ?, is_active = ? WHERE id = ?',
              [major.faculty, major.is_active, existing[0].id]
            );
          } else {
            await connection.execute(
              `INSERT INTO majors (id, code, title, faculty, description, is_active)
               VALUES (?, NULL, ?, ?, '', ?)`,
              [randomBytes(12).toString('hex'), major.title, major.faculty, major.is_active]
            );
          }
        }

        const bankRows = questionBank.map((question) => ({
          id: randomBytes(12).toString('hex'),
          ...question,
          description: question.description || ''
        }));
        await connection.query(
          `INSERT INTO question_bank
             (id, text, description, category, question_type, is_required, is_active)
           VALUES ?`,
          [bankRows.map((question) => [
            question.id, question.text, question.description, question.category,
            question.question_type, question.is_required, question.is_active
          ])]
        );

        const [courses] = await connection.execute('SELECT id FROM courses');
        const seededTexts = bankRows.map((question) => question.text);
        const [existingQuestions] = courses.length
          ? await connection.execute(
            `SELECT id, course_id, bank_question_id, text, question_type
             FROM course_questions
             WHERE text IN (${seededTexts.map(() => '?').join(', ')})`,
            seededTexts
          )
          : [[]];
        const questionsByCourseAndText = new Map();
        existingQuestions.forEach((question) => {
          const key = `${question.course_id}:${question.question_type}:${question.text}`;
          if (!questionsByCourseAndText.has(key)) questionsByCourseAndText.set(key, []);
          questionsByCourseAndText.get(key).push(question);
        });

        const linkedExisting = [];
        const newCourseQuestions = [];
        courses.forEach((course) => {
          bankRows.forEach((question) => {
            const key = `${course.id}:${question.question_type}:${question.text}`;
            const matches = questionsByCourseAndText.get(key) || [];
            if (matches.some((item) => String(item.bank_question_id || '') === question.id)) return;
            const unlinked = matches.find((item) => !item.bank_question_id);
            if (unlinked) {
              linkedExisting.push([unlinked.id, question.id]);
              unlinked.bank_question_id = question.id;
              return;
            }
            newCourseQuestions.push([
              randomBytes(12).toString('hex'), course.id, question.id, question.text,
              question.description, question.category, question.question_type,
              question.is_required, question.is_active
            ]);
          });
        });
        for (let offset = 0; offset < linkedExisting.length; offset += 250) {
          const batch = linkedExisting.slice(offset, offset + 250);
          await connection.execute(
            `UPDATE course_questions SET bank_question_id = CASE id
              ${batch.map(() => 'WHEN ? THEN ?').join(' ')}
              ELSE bank_question_id END
             WHERE id IN (${batch.map(() => '?').join(', ')})`,
            [
              ...batch.flatMap(([id, bankId]) => [id, bankId]),
              ...batch.map(([id]) => id)
            ]
          );
        }
        for (let offset = 0; offset < newCourseQuestions.length; offset += 250) {
          await connection.query(
            `INSERT INTO course_questions
               (id, course_id, bank_question_id, text, description, category,
                question_type, is_required, is_active)
             VALUES ?`,
            [newCourseQuestions.slice(offset, offset + 250)]
          );
        }
        await connection.execute(
          'INSERT INTO schema_migrations (version) VALUES (?)',
          [tvuCatalogAndCourseQuestionBankVersion]
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      }
      applied = true;
    }
    const [tvuCourseQuestionSetRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [tvuCourseQuestionSetsVersion]
    );
    if (!tvuCourseQuestionSetRows.length) {
      const catalogPath = path.join(__dirname, '..', '..', 'database', 'tvu-course-question-sets.json');
      const catalog = JSON.parse(await fs.readFile(catalogPath, 'utf8'));
      const questionSetIsValid = Array.isArray(catalog.core_questions) &&
        catalog.core_questions.length === 15 &&
        catalog.core_questions.filter((question) => question.is_required).length === 10 &&
        catalog.core_questions.every((question) =>
          question.question_type === 'likert' && question.target_type === 'core') &&
        Array.isArray(catalog.sets) && catalog.sets.length === 10 &&
        new Set(catalog.sets.map((set) => set.code)).size === catalog.sets.length &&
        catalog.sets.every((set) => Array.isArray(set.course_questions) &&
          set.course_questions.length === 2 && Array.isArray(set.lecturer_questions) &&
          set.lecturer_questions.length === 2);
      if (!questionSetIsValid || !catalog.shared_course_question?.text) {
        throw new Error('The bundled TVU course question set catalog is invalid.');
      }

      const [bankTargetTypeColumns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'question_bank'
           AND COLUMN_NAME = 'target_type'`
      );
      if (!bankTargetTypeColumns.length) {
        await connection.query(
          `ALTER TABLE question_bank ADD COLUMN target_type
           ENUM('core', 'course', 'lecturer') NOT NULL DEFAULT 'core' AFTER category`
        );
      }
      const [courseQuestionPositionColumns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'course_questions'
           AND COLUMN_NAME = 'position'`
      );
      if (!courseQuestionPositionColumns.length) {
        await connection.query(
          'ALTER TABLE course_questions ADD COLUMN position SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER bank_question_id'
        );
      }
      const [courseQuestionTargetTypeColumns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'course_questions'
           AND COLUMN_NAME = 'target_type'`
      );
      if (!courseQuestionTargetTypeColumns.length) {
        await connection.query(
          `ALTER TABLE course_questions ADD COLUMN target_type
           ENUM('core', 'course', 'lecturer') NOT NULL DEFAULT 'core' AFTER position`
        );
      }
      await connection.query(
        `CREATE TABLE IF NOT EXISTS question_sets (
          id CHAR(24) NOT NULL PRIMARY KEY,
          code VARCHAR(50) NOT NULL UNIQUE,
          title VARCHAR(150) NOT NULL,
          description VARCHAR(1000) NOT NULL DEFAULT '',
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
          INDEX idx_question_sets_active_title (is_active, title)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
      );
      await connection.query(
        `CREATE TABLE IF NOT EXISTS question_set_questions (
          question_set_id CHAR(24) NOT NULL,
          bank_question_id CHAR(24) NOT NULL,
          position SMALLINT UNSIGNED NOT NULL,
          PRIMARY KEY (question_set_id, bank_question_id),
          UNIQUE KEY uq_question_set_position (question_set_id, position),
          CONSTRAINT fk_qsq_set FOREIGN KEY (question_set_id) REFERENCES question_sets(id) ON DELETE CASCADE,
          CONSTRAINT fk_qsq_bank_question FOREIGN KEY (bank_question_id) REFERENCES question_bank(id) ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
      );
      await connection.query(
        `CREATE TABLE IF NOT EXISTS course_question_sets (
          course_id CHAR(24) NOT NULL PRIMARY KEY,
          question_set_id CHAR(24) NOT NULL,
          created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
          INDEX idx_course_question_sets_set (question_set_id),
          CONSTRAINT fk_cqs_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE RESTRICT,
          CONSTRAINT fk_cqs_set FOREIGN KEY (question_set_id) REFERENCES question_sets(id) ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
      );

      const sharedCourseQuestion = {
        ...catalog.shared_course_question,
        description: '',
        is_active: true
      };
      const catalogQuestionRows = [
        ...catalog.core_questions.map((question) => ({
          ...question, description: '', is_active: true
        })),
        sharedCourseQuestion,
        ...catalog.sets.flatMap((set) => [
          ...set.course_questions.map((question) => ({
            ...question, description: '', question_type: 'text',
            is_required: false, is_active: true, target_type: 'course'
          })),
          ...set.lecturer_questions.map((question) => ({
            ...question, description: '', question_type: 'text',
            is_required: false, is_active: true, target_type: 'lecturer'
          }))
        ])
      ];

      await connection.beginTransaction();
      try {
        const [existingBankQuestions] = await connection.execute(
          `SELECT id, text FROM question_bank
           WHERE text IN (${catalogQuestionRows.map(() => '?').join(', ')})
           FOR UPDATE`,
          catalogQuestionRows.map((question) => question.text)
        );
        const bankIdsByText = new Map(
          existingBankQuestions.map((question) => [question.text, question.id])
        );
        for (const question of catalogQuestionRows) {
          let bankId = bankIdsByText.get(question.text);
          if (bankId) {
            await connection.execute(
              `UPDATE question_bank
               SET description = ?, category = ?, target_type = ?, question_type = ?,
                   is_required = ?, is_active = ?
               WHERE id = ?`,
              [
                question.description || '', question.category, question.target_type,
                question.question_type, question.is_required, question.is_active, bankId
              ]
            );
          } else {
            bankId = randomBytes(12).toString('hex');
            await connection.execute(
              `INSERT INTO question_bank
                 (id, text, description, category, target_type, question_type, is_required, is_active)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                bankId, question.text, question.description || '', question.category,
                question.target_type, question.question_type, question.is_required,
                question.is_active
              ]
            );
            bankIdsByText.set(question.text, bankId);
          }
        }

        const setIdsByCode = new Map();
        for (const set of catalog.sets) {
          await connection.execute(
            `INSERT INTO question_sets (id, code, title, description, is_active)
             VALUES (?, ?, ?, ?, TRUE)
             ON DUPLICATE KEY UPDATE title = VALUES(title), description = VALUES(description),
               is_active = TRUE`,
            [randomBytes(12).toString('hex'), set.code, set.title, set.description]
          );
          const [rows] = await connection.execute(
            'SELECT id FROM question_sets WHERE code = ?',
            [set.code]
          );
          if (!rows.length) throw new Error(`Could not create question set ${set.code}.`);
          const setId = rows[0].id;
          setIdsByCode.set(set.code, setId);
          const questionEntries = [
            ...catalog.core_questions,
            sharedCourseQuestion,
            ...set.course_questions.map((question) => ({ ...question, target_type: 'course' })),
            ...set.lecturer_questions.map((question) => ({ ...question, target_type: 'lecturer' }))
          ];
          await connection.execute(
            'DELETE FROM question_set_questions WHERE question_set_id = ?',
            [setId]
          );
          await connection.query(
            `INSERT INTO question_set_questions (question_set_id, bank_question_id, position)
             VALUES ?`,
            [questionEntries.map((question, index) => [
              setId, bankIdsByText.get(question.text), index + 1
            ])]
          );
        }

        const defaultSetId = setIdsByCode.get('software-development');
        const [courses] = await connection.execute('SELECT id FROM courses');
        const [openSurveyCourses] = await connection.execute(
          `SELECT DISTINCT assignment.course_id
           FROM survey_periods AS period
           JOIN teaching_assignments AS assignment ON assignment.id = period.assignment_id
           WHERE period.status = 'open'`
        );
        const openCourseIds = new Set(openSurveyCourses.map((row) => String(row.course_id)));
        const eligibleCourses = courses.filter((course) => !openCourseIds.has(String(course.id)));
        const defaultQuestions = [
          ...catalog.core_questions,
          sharedCourseQuestion,
          ...catalog.sets[0].course_questions.map((question) => ({
            ...question, target_type: 'course', question_type: 'text',
            is_required: false, description: ''
          })),
          ...catalog.sets[0].lecturer_questions.map((question) => ({
            ...question, target_type: 'lecturer', question_type: 'text',
            is_required: false, description: ''
          }))
        ];
        if (eligibleCourses.length) {
          const coursePlaceholders = eligibleCourses.map(() => '?').join(', ');
          const courseIds = eligibleCourses.map((course) => course.id);
          await connection.execute(
            `DELETE FROM course_questions WHERE course_id IN (${coursePlaceholders})`,
            courseIds
          );
          await connection.query(
            `INSERT INTO course_question_sets (course_id, question_set_id) VALUES ?`,
            [eligibleCourses.map((course) => [course.id, defaultSetId])]
          );
          const seededCourseQuestions = eligibleCourses.flatMap((course) =>
            defaultQuestions.map((question, index) => [
              randomBytes(12).toString('hex'),
              course.id,
              bankIdsByText.get(question.text),
              index + 1,
              question.target_type,
              question.text,
              question.description || '',
              question.category,
              question.question_type,
              question.is_required,
              true
            ])
          );
          for (let offset = 0; offset < seededCourseQuestions.length; offset += 200) {
            await connection.query(
              `INSERT INTO course_questions
                 (id, course_id, bank_question_id, position, target_type, text, description,
                  category, question_type, is_required, is_active)
               VALUES ?`,
              [seededCourseQuestions.slice(offset, offset + 200)]
            );
          }
        }
        await connection.execute(
          'INSERT INTO schema_migrations (version) VALUES (?)',
          [tvuCourseQuestionSetsVersion]
        );
        await connection.commit();
        const deferredCount = courses.length - eligibleCourses.length;
        if (deferredCount) {
          console.warn(
            `Question sets were not assigned to ${deferredCount} course(s) with open surveys. Assign a set after those surveys close.`
          );
        }
      } catch (error) {
        await connection.rollback();
        throw error;
      }
      applied = true;
    }
    const [courseSurveyScheduleRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [courseSurveyScheduleVersion]
    );
    if (!courseSurveyScheduleRows.length) {
      for (const [column, definition] of [
        ['survey_starts_at', 'DATETIME(3) NULL'],
        ['survey_ends_at', 'DATETIME(3) NULL']
      ]) {
        const [columns] = await connection.execute(
          `SELECT COLUMN_NAME FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'courses' AND COLUMN_NAME = ?`,
          [column]
        );
        if (!columns.length) {
          await connection.query(`ALTER TABLE courses ADD COLUMN \`${column}\` ${definition}`);
        }
      }
      const [constraints] = await connection.execute(
        `SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
         WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'courses'
           AND CONSTRAINT_NAME = 'chk_course_survey_dates' AND CONSTRAINT_TYPE = 'CHECK'`
      );
      if (!constraints.length) {
        await connection.query(
          `ALTER TABLE courses ADD CONSTRAINT chk_course_survey_dates CHECK (
            (survey_starts_at IS NULL AND survey_ends_at IS NULL)
            OR (survey_starts_at IS NOT NULL AND survey_ends_at IS NOT NULL
                AND survey_starts_at < survey_ends_at)
          )`
        );
      }
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [courseSurveyScheduleVersion]
      );
      applied = true;
    }
    const [singleMajorPerCourseRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [singleMajorPerCourseVersion]
    );
    if (!singleMajorPerCourseRows.length) {
      const [duplicateCourses] = await connection.query(
        `SELECT course_id FROM course_majors
         GROUP BY course_id HAVING COUNT(*) > 1 LIMIT 1`
      );
      if (duplicateCourses.length) {
        throw new Error(
          'Cannot limit courses to one major: duplicate course-major links exist. Reconcile them before retrying.'
        );
      }
      const [indexes] = await connection.execute(
        `SELECT INDEX_NAME FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'course_majors'
           AND INDEX_NAME = 'uq_course_majors_single_course'`
      );
      if (!indexes.length) {
        await connection.query(
          'ALTER TABLE course_majors ADD UNIQUE KEY uq_course_majors_single_course (course_id)'
        );
      }
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [singleMajorPerCourseVersion]
      );
      applied = true;
    }
    const [studentResponseArchiveRows] = await connection.execute(
      'SELECT version FROM schema_migrations WHERE version = ?',
      [studentResponseArchiveVersion]
    );
    if (!studentResponseArchiveRows.length) {
      await connection.query(
        `CREATE TABLE IF NOT EXISTS student_response_archives (
          id CHAR(24) NOT NULL PRIMARY KEY,
          survey_id CHAR(24) NOT NULL,
          student_id CHAR(24) NOT NULL,
          evaluation_id CHAR(24) NOT NULL,
          answers JSON NOT NULL,
          feedback VARCHAR(2000) NOT NULL DEFAULT '',
          submitted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
          UNIQUE KEY uq_student_response_survey_student (survey_id, student_id),
          INDEX idx_student_response_student_submitted (student_id, submitted_at),
          CONSTRAINT fk_student_response_survey FOREIGN KEY (survey_id) REFERENCES survey_periods(id) ON DELETE RESTRICT,
          CONSTRAINT fk_student_response_student FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE RESTRICT,
          CONSTRAINT fk_student_response_evaluation FOREIGN KEY (evaluation_id) REFERENCES evaluations(id) ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
      );
      await connection.execute(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [studentResponseArchiveVersion]
      );
      applied = true;
    }
    return applied;
  } finally {
    connection.release();
  }
}

function migratedAvatarFilename(user, newId) {
  const { role, avatar_filename: filename, id } = user;
  if (!['student', 'lecturer'].includes(role) || typeof filename !== 'string') return filename || '';
  if (!/^(?:[a-f\d]{24}|[0-9]{9})$/i.test(String(id)) || path.basename(filename) !== filename) return filename;
  const prefix = `${role}-${id}-`;
  if (!filename.startsWith(prefix)) return filename;
  const suffix = filename.slice(prefix.length);
  return /^[a-f\d-]{36}\.webp$/i.test(suffix) ? `${role}-${newId}-${suffix}` : filename;
}

if (require.main === module) {
  migrate()
    .then((applied) => console.log(applied ? 'MySQL schema migration applied.' : 'MySQL schema migration is already applied.'))
    .catch((error) => {
      console.error('MySQL migration failed:', error.message || error.code || error.name);
      if (error.avatarRestoreError) {
        console.error('Avatar rollback failed:', error.avatarRestoreError.message || error.avatarRestoreError.code);
      }
      process.exitCode = 1;
    })
    .finally(() => closePool());
}

module.exports = { migrate, migratedAvatarFilename };
