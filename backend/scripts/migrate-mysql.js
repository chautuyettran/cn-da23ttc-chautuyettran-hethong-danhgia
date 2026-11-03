require('dotenv').config();

const fs = require('fs/promises');
const path = require('path');
const { getPool, closePool } = require('../config/mysql');

const initialVersion = '001-initial-schema';
const departmentVersion = '002-user-department';
const questionTypeVersion = '003-survey-question-type';
const accountIdVersion = '004-nine-digit-account-ids';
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`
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
