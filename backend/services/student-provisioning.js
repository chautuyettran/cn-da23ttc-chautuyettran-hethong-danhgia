const bcrypt = require('bcryptjs');
const {
  normalizeEmail, studentIdFromEmail, accountEmailError
} = require('../validators/account');

async function provisionStudentAccount(UserModel, email) {
  const normalizedEmail = normalizeEmail(email);
  const studentId = studentIdFromEmail(normalizedEmail);
  if (!studentId) throw new Error(accountEmailError('student') + ' MSSV phải gồm 6–20 chữ số và trùng với phần trước @.');

  const existing = await UserModel.findOne({ email: normalizedEmail }).select('full_name email role is_active');
  if (existing) return { user: existing, created: false };

  try {
    await UserModel.create({
      full_name: `Sinh viên ${studentId}`,
      email: normalizedEmail,
      institutional_code: studentId,
      password_hash: await bcrypt.hash(studentId, 12),
      role: 'student',
      is_active: true
    });
    const user = await UserModel.findOne({ email: normalizedEmail }).select('full_name email role is_active');
    if (!user) throw new Error('Không thể xác nhận tài khoản sinh viên sau khi provisioning.');
    return { user, created: true };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const racedUser = await UserModel.findOne({ email: normalizedEmail }).select('full_name email role is_active');
    if (!racedUser) throw error;
    return { user: racedUser, created: false };
  }
}

module.exports = { provisionStudentAccount };
