const fieldSets = {
  accounts: [
    { key: 'full_name', label: 'Họ và tên', required: true },
    { key: 'department', label: 'Khoa', required: true, maxLength: 150, helpText: 'Với tài khoản sinh viên, nhập chính xác mã hoặc tên chuyên ngành TVU để lọc học phần và khảo sát.' },
    { key: 'email', label: 'Email', type: 'email', required: true },
    { key: 'password', label: 'Mật khẩu (8–20 ký tự)', type: 'password', required: true, minLength: 8, maxLength: 20 },
    { key: 'role', label: 'Vai trò', type: 'select', required: true, options: [['', 'Chọn vai trò'], ['student', 'Sinh viên'], ['lecturer', 'Giảng viên']] },
    { key: 'institutional_code', label: 'Mã số', required: false, maxLength: 20, pattern: '[0-9]{1,20}', inputMode: 'numeric' },
    { key: 'class_code', label: 'Mã lớp', required: true, maxLength: 30 },
    { key: 'class_name', label: 'Tên lớp', maxLength: 150 },
    { key: 'academic_year', label: 'Năm học', maxLength: 20 }
  ],
  'student-users': [
    { key: 'institutional_code', label: 'Mã số sinh viên', required: false, maxLength: 20, pattern: '[0-9]{1,20}', inputMode: 'numeric' },
    { key: 'full_name', label: 'Họ và tên', required: true },
    { key: 'department', label: 'Khoa', maxLength: 150, helpText: 'Nhập chính xác mã hoặc tên chuyên ngành TVU để lọc học phần và khảo sát cho sinh viên.' },
    { key: 'email', label: 'Email', type: 'email', required: true }
  ],
  'lecturer-users': [
    { key: 'institutional_code', label: 'Mã số giảng viên', required: false, maxLength: 20, pattern: '[0-9]{1,20}', inputMode: 'numeric' },
    { key: 'full_name', label: 'Họ và tên', required: true },
    { key: 'department', label: 'Khoa / bộ môn', required: true, maxLength: 150 },
    { key: 'email', label: 'Email', type: 'email', required: true }
  ],
  lecturers: [
    { key: 'full_name', label: 'Họ và tên', required: true },
    { key: 'department', label: 'Khoa / bộ môn', required: true },
    { key: 'email', label: 'Email', type: 'email', required: true }
  ],
  courses: [
    { key: 'code', label: 'Mã học phần', required: true },
    { key: 'title', label: 'Tên học phần', required: true },
    { key: 'description', label: 'Mô tả', type: 'textarea' },
    { key: 'survey_starts_at', label: 'Thời gian khảo sát bắt đầu', type: 'datetime-local' },
    { key: 'survey_ends_at', label: 'Thời gian khảo sát kết thúc', type: 'datetime-local' }
  ],
  majors: [
    { key: 'code', label: 'Mã ngành TVU', helpText: 'Có thể để trống nếu TVU chưa công bố mã ngành.' },
    { key: 'title', label: 'Tên chuyên ngành', required: true },
    { key: 'faculty', label: 'Nhóm ngành TVU', maxLength: 150 },
    { key: 'description', label: 'Mô tả', type: 'textarea' },
    { key: 'is_active', label: 'Đang công khai', type: 'checkbox' }
  ],
  classes: [
    { key: 'code', label: 'Mã lớp', required: true },
    { key: 'name', label: 'Tên lớp', required: true },
    { key: 'academic_year', label: 'Năm học', required: true }
  ],
  questions: [
    { key: 'text', label: 'Nội dung câu hỏi', type: 'textarea', required: true },
    { key: 'department', label: 'Khoa áp dụng', maxLength: 150, helpText: 'Để trống để áp dụng cho tất cả khoa.' },
    {
      key: 'question_type', label: 'Hình thức trả lời', type: 'select',
      options: [['likert', 'Thang điểm 1–5 (bắt buộc)'], ['text', 'Nhập liệu (không bắt buộc)']]
    },
    { key: 'is_active', label: 'Đang sử dụng', type: 'checkbox' }
  ],
  'lecturer-questions': [
    { key: 'text', label: 'Nội dung câu hỏi', type: 'textarea', required: true },
    { key: 'description', label: 'Mô tả', type: 'textarea' },
    { key: 'is_active', label: 'Đang áp dụng', type: 'checkbox' }
  ],
  policy: [
    { key: 'scope', label: 'Phạm vi giới hạn', type: 'select', options: [['survey', 'Theo từng khảo sát'], ['assignment_period', 'Theo phân công và học kỳ']] },
    { key: 'max_submissions', label: 'Số lần gửi tối đa', type: 'number', required: true, min: 1, max: 10 },
    { key: 'allow_revisions', label: 'Cho phép chỉnh sửa / gửi lại', type: 'checkbox', defaultValue: false },
    { key: 'min_report_responses', label: 'Ngưỡng phản hồi tối thiểu để hiển thị báo cáo', type: 'number', required: true, min: 1, max: 1000 }
  ]
};
const resourceSelect = document.getElementById('resource-select');
const form = document.getElementById('admin-form');
const heading = document.getElementById('form-title');
let editingId = null;
let originalQuestionSetId = '';
let formGeneration = 0;
let pendingSelectLoads = 0;

document.addEventListener('DOMContentLoaded', async () => {
  try {
    const user = await App.currentUser();
    if (!user) return;
    if (user.role !== 'admin') {
      window.location.href = '/';
      return;
    }
    const requestedResource = new URLSearchParams(window.location.search).get('resource');
    if ([...resourceSelect.options].some((option) => option.value === requestedResource)) {
      resourceSelect.value = requestedResource;
    }
    document.getElementById('refresh-admin').addEventListener('click', loadList);
    const syncMajorsButton = document.getElementById('sync-tvu-majors');
    syncMajorsButton.addEventListener('click', syncTvuMajors);
    resourceSelect.addEventListener('change', () => {
      editingId = null;
      syncMajorsButton.hidden = resourceSelect.value !== 'majors';
      renderForm();
      loadList();
      const url = new URL(window.location.href);
      url.searchParams.set('resource', resourceSelect.value);
      window.history.replaceState({}, '', url);
    });
    syncMajorsButton.hidden = resourceSelect.value !== 'majors';
    form.addEventListener('submit', save);
    form.addEventListener('change', applyCourseSurveySchedule);
    document.addEventListener('click', closeMajorSelectorMenus);
    window.addEventListener('scroll', closeMajorSelectorMenusOnScroll, { passive: true });
    await loadList();
    renderForm();
  } catch (error) {
    App.showAlert(error.message);
  }
  if (resource === 'courses' && !body.question_set_id) delete body.question_set_id;
  if (resource === 'courses' && editingId && body.question_set_id &&
      body.question_set_id !== originalQuestionSetId &&
      !window.confirm('Đổi bộ này sẽ thay thế toàn bộ câu hỏi hiện có của học phần. Tiếp tục?')) {
    return;
  }
});

function renderForm(values = {}) {
  formGeneration += 1;
  pendingSelectLoads = 0;
  originalQuestionSetId = values.question_set_id || '';
  form.replaceChildren();
  const resource = resourceSelect.value;
  const isViewingWithoutForm = !editingId
    && ['lecturer-questions', 'student-users', 'lecturer-users', 'question-sets'].includes(resource);
  const formColumn = document.getElementById('admin-form-column');
  const listColumn = document.getElementById('admin-list-column');
  const isAccountForm = resource === 'accounts';
  form.classList.toggle('admin-account-form', isAccountForm);
  formColumn.classList.remove('col-lg-4', 'col-md-12', 'col-xl-5', 'col-12');
  listColumn.classList.remove('col-lg-8', 'col-lg-12', 'col-md-12', 'col-xl-7', 'col-12');
  formColumn.classList.add(isAccountForm ? 'col-12' : 'col-lg-4');
  listColumn.classList.add(isAccountForm ? 'col-12' : 'col-lg-8');
  formColumn.classList.toggle('admin-account-form-column', isAccountForm);
  formColumn.classList.toggle('d-none', isViewingWithoutForm);
  listColumn.classList.toggle('col-lg-12', isViewingWithoutForm);
  heading.textContent = resource === 'accounts'
    ? 'Cấp tài khoản sinh viên / giảng viên'
    : resource === 'student-users' ? 'Thông tin sinh viên'
    : resource === 'lecturer-users' ? 'Thông tin giảng viên'
    : resource === 'question-sets' ? 'Bộ câu hỏi dùng chung'
    : resource === 'surveys' ? values.question_set_id ? 'Tạo đợt khảo sát mới' : 'Tạo lịch khảo sát'
    : editingId ? 'Cập nhật dữ liệu' : 'Thêm dữ liệu';
  if (fieldSets[resource] && (resource !== 'lecturer-questions' || editingId)) {
    const fields = resource === 'questions' && !editingId
      ? fieldSets[resource].filter((field) => field.key !== 'is_active')
      : fieldSets[resource];
    if (['student-users', 'lecturer-users'].includes(resource) && !editingId) {
      const note = document.createElement('p');
      note.className = 'small text-secondary mb-0';
      note.textContent = 'Chọn một người dùng trong danh sách để cập nhật thông tin. Tài khoản mới được cấp tại mục Quản lý tài khoản.';
      form.append(note);
      return;
    }
    fields.forEach((field) => form.append(makeField(field, values[field.key])));
    if (resource === 'student-users' && editingId) {
      addSelectField(
        'class_id',
        'Lớp học',
        '/api/admin/classes',
        (item) => `${item.code} — ${item.name}`,
        false,
        values.class_id || '',
        false
      );
    }
    if (resource === 'courses') {
      addMajorChecklist(values.major_ids || []);
      addSelectField(
        'question_set_id',
        'Bộ câu hỏi áp dụng',
        '/api/admin/question-sets',
        (item) => `${item.title} (${item.question_count} câu)`,
        false,
        values.question_set_id || '',
        !editingId,
        true,
        editingId ? 'Chưa gắn bộ câu hỏi' : 'Chọn bộ câu hỏi'
      );
      const note = document.createElement('p');
      note.className = 'small text-secondary mb-0';
      note.textContent = 'Mốc thời gian được dùng làm mặc định khi tạo khảo sát. Khảo sát tự mở trong khoảng thời gian hiệu lực, trừ khi quản trị viên đóng thủ công. Mỗi học phần dùng một bộ câu hỏi; không thể đổi bộ khi đang có khảo sát mở.';
      form.append(note);
    }
    if (resource === 'policy' && !Object.keys(values).length) {
      const generation = formGeneration;
      App.api('/api/admin/policy').then(({ policy }) => {
        if (generation !== formGeneration) return;
        fieldSets.policy.forEach((field) => {
          const control = form.elements.namedItem(field.key);
          if (field.type === 'checkbox') control.checked = Boolean(policy[field.key]);
          else control.value = policy[field.key];
        });
      }).catch((error) => {
        if (generation === formGeneration) App.showAlert(error.message);
      });
    }
  } else if (resource === 'lecturer-questions') {
    const note = document.createElement('p');
    note.className = 'small text-secondary mb-0';
    note.textContent = 'Chọn Sửa ở câu hỏi hiện có để cập nhật. Câu hỏi giảng viên chỉ được tạo từ cổng giảng viên.';
    form.append(note);
  } else if (resource === 'assignments') {
    addSelectField('lecturer_id', 'Giảng viên', '/api/admin/lecturers', (item) =>
      `${item.lecturer_code || 'Chưa có mã số'} · ${item.full_name}`);
    addSelectField(
      'course_id',
      'Học phần',
      '/api/admin/courses',
      (item) => `${item.code} — ${item.title}`,
      false,
      '',
      true,
      true
    );
    addSelectField('class_id', 'Lớp học', '/api/admin/classes');
    form.append(makeField({ key: 'academic_year', label: 'Năm học', required: true }));
    form.append(makeField({ key: 'semester', label: 'Học kỳ', required: true }));
  } else if (resource === 'surveys') {
    addSelectField('assignment_id', 'Phân công giảng dạy', '/api/admin/assignments/list', (item) =>
      `${item.lecturer_name} · ${item.course_title} (${item.class_name}, ${item.academic_year}, ${item.semester})`,
      false, values.assignment_id || '', true, true, 'Chọn phân công giảng dạy', (item) => ({
        questionSetId: item.question_set_id || '',
        surveyStartsAt: item.survey_starts_at || '',
        surveyEndsAt: item.survey_ends_at || ''
      }));
    addSelectField(
      'question_set_id',
      'Bộ câu hỏi áp dụng',
      '/api/admin/question-sets',
      (item) => `${item.title} (${item.question_count} câu hỏi)`,
      false,
      values.question_set_id || '',
      true,
      true,
      'Chọn bộ câu hỏi'
    );
    form.append(makeField({ key: 'starts_at', label: 'Thời gian bắt đầu', type: 'datetime-local', required: true }));
    form.append(makeField({ key: 'ends_at', label: 'Thời gian kết thúc', type: 'datetime-local', required: true }));
    const status = makeField({ key: 'status', label: 'Trạng thái', type: 'select', options: [['draft', 'Bản nháp'], ['open', 'Đang mở'], ['closed', 'Đã đóng']] });
    form.append(status);
  } else if (resource === 'enrollments') {
    addSelectField('student_id', 'Sinh viên', '/api/admin/students', (item) =>
      `${item.institutional_code || 'Chưa có mã số'} · ${item.full_name} · ${item.email}`);
    addSelectField('class_id', 'Lớp học', '/api/admin/classes');
  }
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'btn btn-primary';
  submit.textContent = resource === 'accounts'
    ? 'Cấp tài khoản'
    : resource === 'lecturer-questions' && !editingId
    ? 'Chọn câu hỏi để sửa'
    : editingId ? 'Lưu thay đổi' : 'Thêm mới';
  submit.disabled = pendingSelectLoads > 0 || (resource === 'lecturer-questions' && !editingId);
  form.append(submit);
  if (resource === 'accounts') setupAccountRoleFields();
  if (editingId) {
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-outline-secondary';
    cancel.textContent = 'Hủy chỉnh sửa';
    cancel.addEventListener('click', () => { editingId = null; renderForm(); });
    form.append(cancel);
  }
}

function setupAccountRoleFields() {
  const roleSelect = form.elements.namedItem('role');
  const codeInput = form.elements.namedItem('institutional_code');
  const classCodeInput = form.elements.namedItem('class_code');
  const classNameInput = form.elements.namedItem('class_name');
  const academicYearInput = form.elements.namedItem('academic_year');
  const submit = form.querySelector('button[type="submit"]');
  const codeLabel = form.querySelector('label[for="field-institutional_code"]');
  const codeWrap = codeInput.closest('.admin-field');
  const classCodeWrap = classCodeInput.closest('.admin-field');
  const classDetails = [classNameInput, academicYearInput];
  const classDetailWraps = classDetails.map((input) => input.closest('.admin-field'));
  let classOptions = [];
  let classOptionsLoaded = false;
  let classOptionsLoading = false;

  function updateFields() {
    const role = roleSelect.value;
    const isStudent = role === 'student';
    const codeLabels = {
      student: 'Mã số sinh viên',
      lecturer: 'Mã số giảng viên'
    };
    codeWrap.classList.remove('d-none');
    codeLabel.textContent = `${codeLabels[role] || 'Mã số'} (không bắt buộc)`;
    codeInput.required = false;
    codeWrap.classList.remove('d-none');
    classCodeWrap.classList.toggle('d-none', !isStudent);
    classCodeInput.required = isStudent;
    updateClassDetails();
    if (!isStudent) {
      classCodeInput.value = '';
      classNameInput.value = '';
      academicYearInput.value = '';
    }
    submit.disabled = !role || pendingSelectLoads > 0 || classOptionsLoading;
    if (isStudent) loadClassOptions();
  }

  function updateClassDetails() {
    const hasClassCode = Boolean(classCodeInput.value.trim());
    const existingClass = classOptions.some((section) =>
      section.code.toUpperCase() === classCodeInput.value.trim().toUpperCase());
    const requiresDetails = roleSelect.value === 'student' && hasClassCode && !existingClass;
    classDetailWraps.forEach((field) => field.classList.toggle('d-none', !requiresDetails));
    classDetails.forEach((input) => { input.required = requiresDetails; });
  }

  async function loadClassOptions() {
    if (classOptionsLoaded || classOptionsLoading) return;
    classOptionsLoading = true;
    submit.disabled = true;
    try {
      const { items } = await App.api('/api/admin/classes');
      classOptions = items;
    } catch (error) {
      classOptions = [];
      App.showAlert(error.message);
    } finally {
      classOptionsLoaded = true;
      classOptionsLoading = false;
      submit.disabled = !roleSelect.value || pendingSelectLoads > 0;
      updateClassDetails();
    }
  }

  roleSelect.addEventListener('change', updateFields);
  classCodeInput.addEventListener('input', updateClassDetails);
  updateFields();
}

function makeField(field, value) {
  const wrap = document.createElement('div');
  wrap.className = 'admin-field';
  const label = document.createElement('label');
  label.className = 'form-label';
  label.htmlFor = `field-${field.key}`;
  label.textContent = field.label;
  let input;
  if (field.type === 'textarea') input = document.createElement('textarea');
  else if (field.type === 'select') {
    input = document.createElement('select');
    field.options?.forEach(([optionValue, text]) => {
      const option = document.createElement('option');
      option.value = optionValue;
      option.textContent = text;
      input.append(option);
    });
  } else input = document.createElement('input');
  input.id = `field-${field.key}`;
  input.name = field.key;
  input.className = field.type === 'checkbox' ? 'form-check-input ms-1' : 'form-control';
  if (field.type === 'checkbox') {
    input.type = 'checkbox';
    input.checked = value === undefined ? field.defaultValue ?? true : Boolean(value);
  } else if (field.type !== 'textarea' && field.type !== 'select') {
    const isDateTime = field.type === 'datetime-local';
    input.type = isDateTime ? 'text' : field.type || 'text';
    if (isDateTime) {
      input.placeholder = 'dd/mm/yyyy HH:mm';
      input.inputMode = 'numeric';
      input.pattern = '[0-9]{2}/[0-9]{2}/[0-9]{4} [0-9]{2}:[0-9]{2}';
      input.title = 'Nhập theo định dạng dd/mm/yyyy HH:mm.';
    }
    if (field.inputMode) input.inputMode = field.inputMode;
    input.required = Boolean(field.required);
    if (field.minLength) input.minLength = field.minLength;
    if (field.min !== undefined) input.min = field.min;
    if (field.max !== undefined) input.max = field.max;
    if (field.key === 'password' && editingId) input.required = false;
    if (field.pattern) input.pattern = field.pattern;
    if (field.maxLength) input.maxLength = field.maxLength;
    input.value = isDateTime ? App.formatDateTimeInput(value) : value ?? '';
  } else if (field.type === 'textarea') {
    input.required = Boolean(field.required);
    input.value = value ?? '';
    input.rows = 3;
  } else {
    input.required = Boolean(field.required);
    input.value = value ?? field.options?.[0]?.[0] ?? '';
  }
  if (field.type === 'datetime-local') {
    wrap.append(label, input, makeDateTimePicker(field, input));
  } else {
    wrap.append(label, input);
  }
  if (field.helpText) {
    const help = document.createElement('small');
    help.className = 'form-text text-secondary';
    help.textContent = field.helpText;
    wrap.append(help);
  }
  return wrap;
}

function makeDateTimePicker(field, input) {
  const picker = document.createElement('div');
  picker.className = 'input-group input-group-sm date-time-picker mt-2';

  const date = document.createElement('input');
  date.type = 'date';
  date.className = 'form-control date-picker';
  date.lang = 'en-GB';
  date.setAttribute('aria-label', `${field.label}: chọn ngày`);
  date.title = 'Chọn ngày trên lịch';

  const hour = document.createElement('select');
  hour.className = 'form-select time-part';
  hour.setAttribute('aria-label', `${field.label}: giờ (24 giờ)`);
  hour.title = 'Giờ (00–23)';
  appendTimeOptions(hour, 23, 'HH');

  const separator = document.createElement('span');
  separator.className = 'input-group-text time-separator';
  separator.textContent = ':';

  const minute = document.createElement('select');
  minute.className = 'form-select time-part';
  minute.setAttribute('aria-label', `${field.label}: phút`);
  minute.title = 'Phút';
  appendTimeOptions(minute, 59, 'mm');
  picker.append(date, hour, separator, minute);

  function syncPickerFromText() {
    const parsed = App.parseDateTimeInput(input.value);
    input.setCustomValidity(input.value && !parsed
      ? 'Nhập ngày giờ hợp lệ theo định dạng dd/mm/yyyy HH:mm.'
      : '');
    if (!parsed) {
      date.value = '';
      hour.value = '';
      minute.value = '';
      return;
    }
    date.value = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
    hour.value = String(parsed.getHours()).padStart(2, '0');
    minute.value = String(parsed.getMinutes()).padStart(2, '0');
  }

  function syncTextFromPicker() {
    const hasSelection = date.value || hour.value || minute.value;
    if (!date.value || !hour.value || !minute.value) {
      input.setCustomValidity(hasSelection ? 'Chọn đủ ngày, giờ và phút.' : '');
      return;
    }
    const [year, month, day] = date.value.split('-');
    input.value = `${day}/${month}/${year} ${hour.value}:${minute.value}`;
    input.setCustomValidity('');
  }

  input.addEventListener('input', syncPickerFromText);
  date.addEventListener('change', syncTextFromPicker);
  hour.addEventListener('change', syncTextFromPicker);
  minute.addEventListener('change', syncTextFromPicker);
  syncPickerFromText();
  return picker;
}

function appendTimeOptions(select, lastValue, placeholder) {
  const emptyOption = document.createElement('option');
  emptyOption.value = '';
  emptyOption.textContent = placeholder;
  select.append(emptyOption);
  for (let value = 0; value <= lastValue; value += 1) {
    const option = document.createElement('option');
    option.value = String(value).padStart(2, '0');
    option.textContent = option.value;
    select.append(option);
  }
}

async function addMajorChecklist(selected = []) {
  const generation = formGeneration;
  pendingSelectLoads += 1;
  const wrap = document.createElement('div');
  wrap.className = 'admin-field';
  const label = document.createElement('label');
  label.className = 'form-label';
  label.htmlFor = `major-selector-toggle-${generation}`;
  label.textContent = 'Chuyên ngành áp dụng';
  const selector = document.createElement('div');
  selector.className = 'major-selector';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = label.htmlFor;
  toggle.className = 'form-select text-start major-selector-toggle';
  toggle.textContent = 'Chọn chuyên ngành';
  toggle.setAttribute('aria-expanded', 'false');
  const menu = document.createElement('div');
  menu.id = `major-selector-menu-${generation}`;
  menu.className = 'major-selector-menu';
  menu.hidden = true;
  toggle.setAttribute('aria-controls', menu.id);
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'form-control';
  search.placeholder = 'Tìm chuyên ngành';
  search.setAttribute('aria-label', 'Tìm chuyên ngành');
  const list = document.createElement('div');
  list.className = 'major-options-list';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'Chọn tối đa một chuyên ngành');
  const summary = document.createElement('small');
  summary.className = 'form-text text-secondary';
  menu.append(search, list);
  selector.append(toggle, menu);
  wrap.append(label, selector, summary);

  toggle.addEventListener('click', (event) => {
    event.stopPropagation();
    menu.hidden = !menu.hidden;
    toggle.setAttribute('aria-expanded', String(!menu.hidden));
    menu.classList.remove('open-above');
    if (!menu.hidden) {
      const bounds = toggle.getBoundingClientRect();
      const spaceBelow = window.innerHeight - bounds.bottom;
      const menuHeight = menu.getBoundingClientRect().height;
      if (spaceBelow < menuHeight + 48 && bounds.top > menuHeight) {
        menu.classList.add('open-above');
      }
      search.focus();
    }
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.focus();
  });

  try {
    const { items } = await App.api('/api/admin/majors');
    if (generation !== formGeneration) return;
    const selectedIds = new Set(selected.map(String));
    const emptyOption = document.createElement('div');
    emptyOption.className = 'form-check';
    const emptyRadio = document.createElement('input');
    emptyRadio.type = 'radio';
    emptyRadio.className = 'form-check-input';
    emptyRadio.name = 'major_ids';
    emptyRadio.value = '';
    emptyRadio.id = `major-none-${generation}`;
    emptyRadio.checked = selectedIds.size === 0;
    const emptyLabel = document.createElement('label');
    emptyLabel.className = 'form-check-label';
    emptyLabel.htmlFor = emptyRadio.id;
    emptyLabel.textContent = 'Không áp dụng chuyên ngành';
    emptyRadio.dataset.label = emptyLabel.textContent;
    emptyOption.append(emptyRadio, emptyLabel);
    list.append(emptyOption);
    const optionRows = items.map((item) => {
      const option = document.createElement('div');
      option.className = 'form-check';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.className = 'form-check-input';
      radio.name = 'major_ids';
      radio.value = item.id;
      radio.id = `major-${item.id}`;
      radio.checked = selectedIds.has(String(item.id));
      const optionLabel = document.createElement('label');
      optionLabel.className = 'form-check-label';
      optionLabel.htmlFor = radio.id;
      optionLabel.textContent = `${item.code ? `${item.code} · ` : ''}${item.title}`;
      radio.dataset.label = optionLabel.textContent;
      option.append(radio, optionLabel);
      list.append(option);
      return { option, text: optionLabel.textContent.toLocaleLowerCase('vi') };
    });
    const updateSelection = () => {
      const checked = [...list.querySelectorAll('input[name="major_ids"]:checked')];
      const selectedLabel = checked[0]?.value ? checked[0].dataset.label : '';
      summary.textContent = selectedLabel ? 'Đã chọn 1 chuyên ngành' : 'Chưa chọn chuyên ngành';
      toggle.textContent = !selectedLabel
        ? 'Chọn chuyên ngành'
        : selectedLabel;
      toggle.title = selectedLabel;
    };
    search.addEventListener('input', () => {
      const query = search.value.trim().toLocaleLowerCase('vi');
      optionRows.forEach(({ option, text }) => {
        option.hidden = query !== '' && !text.includes(query);
      });
    });
    list.addEventListener('change', updateSelection);
    updateSelection();
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'text-secondary mb-0';
      empty.textContent = 'Chưa có chuyên ngành trong danh mục.';
      list.append(empty);
    }
  } catch (error) {
    if (generation === formGeneration) App.showAlert(error.message);
  } finally {
    if (generation === formGeneration) pendingSelectLoads -= 1;
  }
  if (generation === formGeneration) {
    const submit = form.querySelector('button[type="submit"]');
    form.insertBefore(wrap, submit || null);
    if (submit) submit.disabled = pendingSelectLoads > 0;
  }
}

function closeMajorSelectorMenus(event) {
  closeOpenMajorSelectorMenus(event.target);
}

function closeMajorSelectorMenusOnScroll() {
  closeOpenMajorSelectorMenus();
}

function closeOpenMajorSelectorMenus(exceptTarget = null) {
  form.querySelectorAll('.major-selector-menu:not([hidden])').forEach((menu) => {
    const selector = menu.closest('.major-selector');
    if (exceptTarget && selector.contains(exceptTarget)) return;
    menu.hidden = true;
    selector.querySelector('.major-selector-toggle').setAttribute('aria-expanded', 'false');
  });
}

function applyCourseSurveySchedule(event) {
  if (resourceSelect.value !== 'surveys' || event.target.name !== 'assignment_id') return;
  const selected = event.target.selectedOptions[0];
  const start = form.elements.namedItem('starts_at');
  const end = form.elements.namedItem('ends_at');
  const questionSet = form.elements.namedItem('question_set_id');
  if (questionSet) {
    questionSet.value = selected?.dataset.questionSetId || '';
  }
  if (!start || !end) return;
  start.value = App.formatDateTimeInput(selected?.dataset.surveyStartsAt);
  end.value = App.formatDateTimeInput(selected?.dataset.surveyEndsAt);
  start.dispatchEvent(new Event('input'));
  end.dispatchEvent(new Event('input'));
}

async function addSelectField(key, labelText, endpoint, labeler, multiple = false, selected = '', required = true, includeEmpty = false, emptyLabel = includeEmpty ? 'Chọn học phần' : 'Không liên kết', optionData) {
  const generation = formGeneration;
  pendingSelectLoads += 1;
  const wrap = makeField({ key, label: labelText, type: 'select' });
  const select = wrap.querySelector('select');
  select.replaceChildren();
  select.multiple = multiple;
  select.required = required;
  select.disabled = true;
  if (multiple) select.size = 5;
  try {
    const { items } = await App.api(endpoint);
    if (generation !== formGeneration) return;
    if (!multiple && (!required || includeEmpty)) {
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = emptyLabel;
      select.append(empty);
    }
    items.forEach((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = labeler ? labeler(item) : `${item.code || ''} ${item.title || item.name || item.full_name || ''}`.trim();
      if (optionData) {
        Object.entries(optionData(item)).forEach(([dataKey, value]) => {
          if (dataKey === 'isContinuous') option.disabled = Boolean(value);
          else option.dataset[dataKey] = String(value ?? '');
        });
      }
      if (multiple ? selected.map(String).includes(String(item.id)) : String(item.id) === String(selected)) {
        option.selected = true;
      }
      select.append(option);
    });
    if (key === 'question_set_id' && !selected) {
      const assignment = form.elements.namedItem('assignment_id');
      select.value = assignment?.selectedOptions[0]?.dataset.questionSetId || '';
    }
    if (!items.length && required) {
      const option = document.createElement('option');
      option.textContent = 'Chưa có dữ liệu — hãy tạo danh mục trước';
      option.disabled = true;
      select.append(option);
    }
    select.disabled = !items.length && required;
  } catch (error) {
    if (generation === formGeneration) App.showAlert(error.message);
  } finally {
    if (generation === formGeneration) {
      pendingSelectLoads -= 1;
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = pendingSelectLoads > 0;
    }
  }
  if (generation === formGeneration) {
    const submit = form.querySelector('button[type="submit"]');
    form.insertBefore(wrap, submit || null);
  }
}

async function syncTvuMajors() {
  const button = document.getElementById('sync-tvu-majors');
  if (!window.confirm('Đồng bộ toàn bộ mục ngành đại học, kể cả mục chưa có mã và đang cập nhật, từ danh mục TVU?')) {
    return;
  }
  App.setBusy(button, true, 'Đang đồng bộ…');
  try {
    const result = await App.api('/api/admin/majors/sync-tvu', {
      method: 'POST',
      body: JSON.stringify({})
    });
    App.showAlert(result.message, 'success');
    await loadList();
  } catch (error) {
    App.showAlert(error.message);
  } finally {
    App.setBusy(button, false);
  }
}

async function save(event) {
  event.preventDefault();
  if (!form.reportValidity()) return;
  if ([...form.querySelectorAll('select')].some((select) => select.disabled || (select.required && !select.value))) {
    App.showAlert('Hãy tạo các danh mục liên quan trước khi tiếp tục.');
    return;
  }
  const resource = resourceSelect.value;
  const button = form.querySelector('button[type="submit"]');
  const body = {};
  new FormData(form).forEach((value, key) => { body[key] = value; });
  body.institutional_code = String(body.institutional_code || '').trim();
  if (resource === 'accounts' && body.role !== 'student') {
    delete body.class_code;
    delete body.class_name;
    delete body.academic_year;
  }
  form.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => { body[checkbox.name] = checkbox.checked; });
  form.querySelectorAll('select[multiple]').forEach((select) => {
    body[select.name] = [...select.selectedOptions].map((option) => option.value);
  });
  if (resource === 'courses') {
    body.major_ids = [...form.querySelectorAll('input[name="major_ids"]:checked')]
      .map((radio) => radio.value)
      .filter(Boolean);
  }
  let endpoint = `/api/admin/${resource}`;
  let method = editingId ? 'PUT' : 'POST';
  if (resource === 'assignments') endpoint = '/api/admin/assignments';
  if (resource === 'surveys') {
    const startsAt = App.parseDateTimeInput(body.starts_at);
    const endsAt = App.parseDateTimeInput(body.ends_at);
    if (!startsAt || !endsAt) {
      App.showAlert('Thời gian khảo sát phải theo định dạng dd/mm/yyyy HH:mm.');
      return;
    }
    body.starts_at = startsAt.toISOString();
    body.ends_at = endsAt.toISOString();
  }
  if (resource === 'enrollments') endpoint = '/api/admin/enrollments';
  if (resource === 'policy') {
    endpoint = '/api/admin/policy';
    method = 'PUT';
  }
  if (editingId) endpoint += `/${editingId}`;
  App.setBusy(button, true);
  try {
    const result = await App.api(endpoint, { method, body: JSON.stringify(body) });
    App.showAlert(result.message, 'success');
    editingId = null;
    renderForm();
    await loadList();
  } catch (error) {
    App.showAlert(error.message);
    App.setBusy(button, false);
  }
}

async function loadList() {
  const resource = resourceSelect.value;
  const head = document.getElementById('admin-head');
  const body = document.getElementById('admin-body');
  const status = document.getElementById('list-status');
  head.replaceChildren();
  body.replaceChildren();
  status.textContent = 'Đang tải…';
  try {
    let endpoint = `/api/admin/${resource}`;
    if (resource === 'assignments' || resource === 'surveys') endpoint += '/list';
    if (resource === 'enrollments') endpoint = '/api/admin/enrollments/list';
    if (resource === 'password-requests') endpoint = '/api/admin/password-requests/list';
    const response = await App.api(endpoint);
    const items = resource === 'policy' ? [response.policy] : response.items;
    const columns = resource === 'policy' ? ['scope', 'max_submissions', 'allow_revisions', 'min_report_responses'] :
      resource === 'accounts' ? ['institutional_code', 'full_name', 'department', 'email', 'role', 'phone_number', 'phone_verified', 'is_active'] :
      resource === 'student-users' ? ['institutional_code', 'full_name', 'class_name', 'department', 'email', 'is_active'] :
      resource === 'lecturer-users' ? ['institutional_code', 'full_name', 'department', 'email', 'is_active'] :
      resource === 'lecturers' ? ['lecturer_code', 'full_name', 'department', 'email'] :
      resource === 'password-requests' ? ['email', 'purpose', 'status', 'created_at'] :
      resource === 'courses' ? ['code', 'title', 'description', 'major_names', 'survey_starts_at', 'survey_ends_at', 'question_set_title'] :
      resource === 'majors' ? ['code', 'title', 'faculty', 'is_active'] :
      resource === 'question-sets' ? ['code', 'title', 'question_count', 'required_count'] :
      resource === 'assignments' ? ['lecturer_code', 'lecturer_name', 'course_title', 'class_name', 'academic_year', 'semester'] :
      resource === 'surveys' ? ['lecturer_code', 'title', 'course_title', 'class_name', 'status', 'starts_at', 'ends_at'] :
      resource === 'enrollments' ? ['student_code', 'full_name', 'email', 'class_name'] :
      resource === 'questions' ? ['text', 'department', 'question_type', 'is_active'] :
      resource === 'lecturer-questions' ? ['lecturer_code', 'lecturer_name', 'course_title', 'class_name', 'text', 'is_active'] :
      resource === 'classes' ? ['code', 'name', 'academic_year'] :
      (fieldSets[resource] || []).map((field) => field.key);
    const labels = { institutional_code: 'Mã số', student_code: 'Mã số sinh viên', lecturer_code: 'Mã số giảng viên', full_name: 'Họ và tên', department: 'Khoa', email: 'Email', code: 'Mã', title: 'Tên', description: 'Mô tả', faculty: 'Nhóm ngành TVU', major_names: 'Chuyên ngành', survey_starts_at: 'Bắt đầu khảo sát', survey_ends_at: 'Kết thúc khảo sát', question_set_title: 'Bộ câu hỏi hiện dùng', question_count: 'Số câu', required_count: 'Câu bắt buộc', course_code: 'Mã học phần', lecturers: 'Giảng viên giảng dạy', lecturer_name: 'Giảng viên giảng dạy', name: 'Tên lớp', academic_year: 'Năm học', semester: 'Học kỳ', text: 'Nội dung câu hỏi', category: 'Nhóm câu hỏi', question_type: 'Hình thức trả lời', is_active: 'Hoạt động', is_required: 'Bắt buộc', role: 'Vai trò', lecturer_id: 'Giảng viên', course_title: 'Học phần', class_name: 'Lớp', status: 'Trạng thái', starts_at: 'Bắt đầu', ends_at: 'Kết thúc', class_id: 'Lớp', scope: 'Phạm vi', max_submissions: 'Số lần gửi tối đa', allow_revisions: 'Cho phép chỉnh sửa', min_report_responses: 'Ngưỡng báo cáo', phone_number: 'Điện thoại khôi phục', phone_verified: 'Đã xác minh điện thoại', purpose: 'Loại yêu cầu', created_at: 'Thời gian gửi' };
    const header = document.createElement('tr');
    [...columns.map((key) => labels[key] || key), 'Thao tác'].forEach((text) => {
      const th = document.createElement('th');
      th.textContent = text;
      header.append(th);
    });
    head.append(header);
    items.forEach((item) => {
      const row = document.createElement('tr');
      row.dataset.itemId = item.id || '';
      columns.forEach((key) => {
        const cell = document.createElement('td');
        let value = item[key];
        if (key === 'is_active') value = item.is_active ? 'Đang hoạt động' : 'Đã khóa';
        if (key === 'phone_verified') value = item.phone_verified ? 'Đã xác minh' : 'Chưa xác minh';
        if (key === 'allow_revisions') value = item.allow_revisions ? 'Có' : 'Không';
        if (key === 'status' && resource === 'surveys') {
          value = item.is_open ? 'Đang mở' : 'Không mở';
        }
        if (key === 'ends_at' && item.is_continuous) value = 'Không giới hạn';
        if ((key === 'starts_at' || (key === 'ends_at' && !item.is_continuous)) && value) {
          value = App.formatDateTime(value);
        }
        if (['survey_starts_at', 'survey_ends_at'].includes(key)) {
          value = value ? App.formatDateTime(value) : 'Chưa thiết lập';
        }
        if (key === 'is_required') value = item.is_required ? 'Có' : 'Không';
        if (key === 'scope') value = item.scope === 'survey' ? 'Theo từng khảo sát' : 'Theo phân công và học kỳ';
        if (key === 'role') value = ({ admin: 'Quản trị viên', lecturer: 'Giảng viên', student: 'Sinh viên' })[value] || value;
        if (key === 'purpose') value = value === 'recover' ? 'Lấy lại mật khẩu' : 'Đổi mật khẩu';
        if (key === 'status') value = ({ pending: 'Chưa duyệt', approved: 'Đã duyệt', rejected: 'Đã từ chối' })[value] || value;
        if (key === 'created_at' && value) value = App.formatDateTime(value);
        if (key === 'question_type') value = value === 'text'
          ? `Nhập liệu (${item.is_required ? 'bắt buộc' : 'không bắt buộc'})`
          : 'Thang điểm 1–5';
        if (['institutional_code', 'student_code', 'lecturer_code'].includes(key) && !value) {
          value = key === 'institutional_code' && item.role === 'admin' ? '—' : 'Chưa cập nhật';
        }
        cell.textContent = value ?? '—';
        row.append(cell);
      });
      const actions = document.createElement('td');
      if (resource === 'password-requests') {
        if (item.status === 'pending') {
          actions.append(makeActionButton('Duyệt', 'btn-outline-success', async () => {
            const result = await App.api(`/api/admin/password-requests/${item.id}/approve`, { method: 'PUT' });
            await loadList();
            return result;
          }));
          actions.append(document.createTextNode(' '), makeActionButton('Từ chối', 'btn-outline-danger', async () => {
            const result = await App.api(`/api/admin/password-requests/${item.id}/reject`, { method: 'PUT' });
            await loadList();
            return result;
          }));
        } else {
          actions.textContent = '—';
        }
      } else if (resource === 'question-sets') {
        const detailLink = document.createElement('a');
        detailLink.className = 'btn btn-sm btn-outline-primary';
        detailLink.href = `/main/question-details.html?type=question-set&id=${encodeURIComponent(item.id)}`;
        detailLink.textContent = 'Xem chi tiết';
        actions.append(detailLink);
      } else if (resource === 'courses') {
        const detailLink = document.createElement('a');
        detailLink.className = 'btn btn-sm btn-outline-primary';
        detailLink.href = `/main/question-details.html?type=course&id=${encodeURIComponent(item.id)}`;
        detailLink.textContent = 'Xem chi tiết';
        actions.append(detailLink);
      }
      if (resource === 'accounts') {
        if (item.role === 'admin') {
          actions.textContent = 'Tài khoản cố định';
          row.append(actions);
          body.append(row);
          return;
        }
        const toggle = makeActionButton(item.is_active ? 'Khóa' : 'Mở', item.is_active ? 'btn-outline-danger' : 'btn-outline-success', async () => {
          const result = await App.api(`/api/admin/users/${item.id}/status`, { method: 'PUT', body: JSON.stringify({ is_active: !item.is_active }) });
          await loadList();
          return result;
        });
        const verification = item.phone_number
          ? makeActionButton(
            item.phone_verified ? 'Bỏ xác minh SĐT' : 'Xác minh SĐT',
            item.phone_verified ? 'btn-outline-warning' : 'btn-outline-success',
            async () => {
              const result = await App.api(`/api/admin/users/${item.id}/phone-verification`, {
                method: 'PUT',
                body: JSON.stringify({ phone_verified: !item.phone_verified })
              });
              await loadList();
              return result;
            }
          )
          : null;
        if (verification) actions.append(document.createTextNode(' '), verification);
        actions.append(document.createTextNode(' '), toggle);
      } else if (['student-users', 'lecturer-users'].includes(resource)) {
        const edit = makeActionButton('Sửa thông tin', 'btn-outline-primary', () => {
          editingId = item.id;
          renderForm(item);
          heading.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        actions.append(edit);
      } else if (resource === 'question-sets') {
        row.append(actions);
        body.append(row);
        return;
      } else if (fieldSets[resource]) {
        if (resource === 'classes') {
          const studentsLink = document.createElement('a');
          studentsLink.className = 'btn btn-sm btn-outline-secondary';
          studentsLink.href = `/main/class-students.html?classId=${encodeURIComponent(item.id)}`;
          studentsLink.textContent = 'Danh sách sinh viên';
          actions.append(studentsLink, document.createTextNode(' '));
        }
        const edit = makeActionButton('Sửa', 'btn-outline-primary', () => {
          editingId = item.id;
          renderForm(item);
          heading.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        const remove = makeActionButton('Xóa', 'btn-outline-danger', async () => {
          if (!window.confirm('Bạn có chắc muốn xóa dữ liệu này?')) return;
          const result = await App.api(`/api/admin/${resource}/${item.id}`, { method: 'DELETE' });
          await loadList();
          return result;
        });
        actions.append(edit, document.createTextNode(' '), remove);
      } else if (resource === 'assignments') {
        actions.append(makeActionButton('Xóa', 'btn-outline-danger', async () => {
          if (!window.confirm('Xóa phân công giảng dạy này?')) return;
          const result = await App.api(`/api/admin/assignments/${item.id}`, { method: 'DELETE' });
          await loadList();
          return result;
        }));
      } else if (resource === 'surveys') {
        actions.append(makeActionButton(item.is_open ? 'Đóng' : 'Mở', item.is_open ? 'btn-outline-danger' : 'btn-outline-success', async () => {
          const status = item.is_open ? 'closed' : 'open';
          const result = await App.api(`/api/admin/surveys/${item.id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
          await loadList();
          return result;
        }));
        if (item.is_continuous) {
          actions.append(document.createTextNode(' '), makeActionButton('Xóa', 'btn-outline-danger', async () => {
            if (!window.confirm('CẢNH BÁO: Xóa khảo sát “Đánh giá liên tục” sẽ xóa toàn bộ lượt gửi, phiếu đánh giá, dữ liệu lịch sử và câu hỏi liên quan. Không thể hoàn tác. Tiếp tục?')) return;
            const result = await App.api(`/api/admin/surveys/${item.id}`, { method: 'DELETE' });
            await loadList();
            return result;
          }));
        }
        if (!item.is_continuous) {
          actions.append(document.createTextNode(' '), makeActionButton('Tạo đợt mới', 'btn-outline-primary', () => {
            resourceSelect.value = 'surveys';
            editingId = null;
            renderForm({
              assignment_id: item.assignment_id,
              question_set_id: item.question_set_id || '',
              title: `${item.title} - Đợt mới`,
              description: item.description || '',
              starts_at: item.starts_at,
              ends_at: item.ends_at,
              status: 'draft'
            });
            heading.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }));
        }
      } else if (resource === 'enrollments') {
        actions.append(makeActionButton('Gỡ khỏi lớp', 'btn-outline-danger', async () => {
          if (!window.confirm('Gỡ sinh viên này khỏi lớp?')) return;
          const result = await App.api(`/api/admin/enrollments/${item.class_id}/${item.student_id}`, { method: 'DELETE' });
          await loadList();
          return result;
        }));
      }
      row.append(actions);
      body.append(row);
    });
    status.textContent = `${items.length} mục`;
    if (!items.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = columns.length + 1;
      cell.className = 'text-secondary py-4';
      cell.textContent = 'Chưa có dữ liệu.';
      row.append(cell);
      body.append(row);
    }
  } catch (error) {
    status.textContent = '';
    App.showAlert(error.message);
  }
}

function makeActionButton(text, style, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `btn btn-sm ${style}`;
  button.textContent = text;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const result = await action();
      if (result?.message) App.showAlert(result.message, 'success');
    } catch (error) {
      App.showAlert(error.message);
    } finally {
      button.disabled = false;
    }
  });
  return button;
}
