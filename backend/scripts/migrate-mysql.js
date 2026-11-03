require('dotenv').config();

const fs = require('fs/promises');
const path = require('path');
const { getPool, closePool } = require('../config/mysql');

const initialVersion = '001-initial-schema';
const departmentVersion = '002-user-department';
const questionTypeVersion = '003-survey-question-type';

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
    return applied;
  } finally {
    connection.release();
  }
}

if (require.main === module) {
  migrate()
    .then((applied) => console.log(applied ? 'MySQL schema migration applied.' : 'MySQL schema migration is already applied.'))
    .catch((error) => {
      console.error('MySQL migration failed:', error.code || error.name);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}

module.exports = { migrate };
