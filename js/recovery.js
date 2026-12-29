document.addEventListener('DOMContentLoaded', () => {
  const modes = document.getElementById('mode-selection');
  const panel = document.getElementById('recovery-panel');
  const form = document.getElementById('recovery-form');
  const modeTitle = document.getElementById('mode-title');
  const emailInput = document.getElementById('recovery-email');
  const passwordInput = document.getElementById('new-password');
  const confirmationInput = document.getElementById('confirm-password');
  const passwordFields = document.getElementById('password-fields');
  let purpose = '';

  document.querySelectorAll('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => selectMode(button.dataset.mode));
  });
  document.getElementById('back-to-modes').addEventListener('click', () => {
    panel.classList.add('d-none');
    modes.classList.remove('d-none');
    App.showAlert('');
  });
  form.addEventListener('submit', submit);

  async function selectMode(nextPurpose) {
    purpose = nextPurpose;
    form.reset();
    modeTitle.textContent = nextPurpose === 'recover' ? 'Lấy lại mật khẩu' : 'Đổi mật khẩu';
    passwordFields.classList.toggle('d-none', nextPurpose === 'recover');
    passwordInput.required = nextPurpose === 'change';
    confirmationInput.required = nextPurpose === 'change';
    passwordInput.disabled = nextPurpose === 'recover';
    confirmationInput.disabled = nextPurpose === 'recover';
    passwordInput.value = '';
    confirmationInput.value = '';
    modes.classList.add('d-none');
    panel.classList.remove('d-none');
    App.showAlert('');
  }

  async function submit(event) {
    event.preventDefault();
    if (!form.reportValidity()) return;
    confirmationInput.setCustomValidity(
      purpose === 'recover' || passwordInput.value === confirmationInput.value
        ? ''
        : 'Mật khẩu nhập lại không khớp.'
    );
    if (!form.reportValidity()) return;
    const button = document.getElementById('save-password');
    button.textContent = purpose === 'recover' ? 'Gửi yêu cầu lấy lại' : 'Gửi yêu cầu đổi mật khẩu';
    App.setBusy(button, true, 'Đang cập nhật…');
    try {
      const result = await App.api('/api/auth/recovery/password-request', {
        method: 'POST',
        body: JSON.stringify({
          purpose,
          email: emailInput.value.trim(),
          password: passwordInput.value,
          confirmPassword: confirmationInput.value
        })
      });
      form.reset();
      App.showAlert(result.message, 'success');
    } catch (error) {
      App.showAlert(error.message);
    } finally {
      App.setBusy(button, false);
    }
  }
});
