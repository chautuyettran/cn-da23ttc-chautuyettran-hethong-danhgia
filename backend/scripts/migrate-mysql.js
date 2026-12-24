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
