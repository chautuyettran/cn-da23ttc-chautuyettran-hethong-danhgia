const fieldSets = {
  accounts: [
    { key: 'full_name', label: 'Họ và tên', required: true },
    { key: 'department', label: 'Khoa', required: true, maxLength: 150 },
    { key: 'email', label: 'Email', type: 'email', required: true },
    { key: 'password', label: 'Mật khẩu (8–20 ký tự)', type: 'password', required: true, minLength: 8, maxLength: 20 },
    { key: 'role', label: 'Vai trò', type: 'select', required: true, options: [['', 'Chọn vai trò'], ['student', 'Sinh viên'], ['lecturer', 'Giảng viên']] },
    { key: 'institutional_code', label: 'Mã số', required: true, maxLength: 20, pattern: '[0-9]{1,20}', inputMode: 'numeric' },
    { key: 'class_code', label: 'Mã lớp', required: true, maxLength: 30 },
    { key: 'class_name', label: 'Tên lớp', maxLength: 150 },
    { key: 'academic_year', label: 'Năm học', maxLength: 20 }
  ],
  'student-users': [
    { key: 'institutional_code', label: 'Mã số sinh viên', required: true, maxLength: 20, pattern: '[0-9]{1,20}', inputMode: 'numeric' },
    { key: 'full_name', label: 'Họ và tên', required: true },
    { key: 'department', label: 'Khoa', maxLength: 150 },
    { key: 'email', label: 'Email', type: 'email', required: true }
  ],
  'lecturer-users': [
    { key: 'institutional_code', label: 'Mã số giảng viên', required: true, maxLength: 20, pattern: '[0-9]{1,20}', inputMode: 'numeric' },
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
    { key: 'description', label: 'Mô tả', type: 'textarea' }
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
    resourceSelect.addEventListener('change', () => { editingId = null; renderForm(); loadList(); });
    document.getElementById('refresh-admin').addEventListener('click', loadList);
    form.addEventListener('submit', save);
    await loadList();
    renderForm();
  } catch (error) {
    App.showAlert(error.message);
  }
});

function renderForm(values = {}) {
  formGeneration += 1;
  pendingSelectLoads = 0;
  form.replaceChildren();
  const resource = resourceSelect.value;
  const isViewingWithoutForm = !editingId
    && ['lecturer-questions', 'student-users', 'lecturer-users'].includes(resource);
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
      addSelectField(
        'lecturer_id',
        'Giảng viên giảng dạy',
        '/api/admin/lecturers',
        (item) => item.full_name,
        false,
        values.lecturer_id || ''
      );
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
      (item) => `${item.code} — ${item.title} (${item.lecturer_name || 'Chưa có giảng viên'})`,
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
      `${item.lecturer_name} · ${item.course_title} (${item.class_name}, ${item.academic_year}, ${item.semester})`);
    form.append(makeField({ key: 'title', label: 'Tên khảo sát', required: true }));
    form.append(makeField({ key: 'description', label: 'Mô tả', type: 'textarea' }));
    form.append(makeField({ key: 'starts_at', label: 'Bắt đầu', type: 'datetime-local', required: true }));
    form.append(makeField({ key: 'ends_at', label: 'Kết thúc', type: 'datetime-local', required: true }));
    const status = makeField({ key: 'status', label: 'Trạng thái', type: 'select', options: [['draft', 'Bản nháp'], ['open', 'Đang mở'], ['closed', 'Đã đóng']] });
    form.append(status);
    const note = document.createElement('p');
    note.className = 'small text-secondary mb-0';
    note.textContent = 'Tất cả câu hỏi chung đang hoạt động sẽ tự động hiển thị trong mọi khảo sát.';
    form.append(note);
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
    codeWrap.classList.toggle('d-none', !role);
    codeLabel.textContent = codeLabels[role] || 'Mã số';
    codeInput.required = Boolean(role);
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
    input.type = field.type || 'text';
    if (field.inputMode) input.inputMode = field.inputMode;
    input.required = Boolean(field.required);
    if (field.minLength) input.minLength = field.minLength;
    if (field.min !== undefined) input.min = field.min;
    if (field.max !== undefined) input.max = field.max;
    if (field.key === 'password' && editingId) input.required = false;
    if (field.pattern) input.pattern = field.pattern;
    if (field.maxLength) input.maxLength = field.maxLength;
    input.value = value ?? '';
  } else if (field.type === 'textarea') {
    input.required = Boolean(field.required);
    input.value = value ?? '';
    input.rows = 3;
  } else {
    input.required = Boolean(field.required);
    input.value = value ?? field.options?.[0]?.[0] ?? '';
  }
  if (field.type === 'checkbox') wrap.append(label, input);
  else wrap.append(label, input);
  if (field.helpText) {
    const help = document.createElement('small');
    help.className = 'form-text text-secondary';
    help.textContent = field.helpText;
    wrap.append(help);
  }
  return wrap;
}

async function addSelectField(key, labelText, endpoint, labeler, multiple = false, selected = '', required = true, includeEmpty = false) {
  const generation = formGeneration;
  pendingSelectLoads += 1;
  const wrap = makeField({ key, label: labelText, type: 'select' });
  const select = wrap.querySelector('select');
  select.replaceChildren();
  select.multiple = multiple;
  select.required = required;
  select.disabled = true;
  if (multiple) select.size = 5;
  if (key === 'lecturer_id' && resourceSelect.value === 'assignments') {
    select.addEventListener('change', filterAssignmentCourses);
  }
  try {
    const { items } = await App.api(endpoint);
    if (generation !== formGeneration) return;
    if (!multiple && (!required || includeEmpty)) {
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = includeEmpty ? 'Chọn học phần' : 'Không liên kết';
      select.append(empty);
    }
    items.forEach((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = labeler ? labeler(item) : `${item.code || ''} ${item.title || item.name || item.full_name || ''}`.trim();
      if (key === 'course_id' && resourceSelect.value === 'assignments') {
        option.dataset.lecturerId = item.lecturer_id || '';
      }
      if (String(item.id) === String(selected)) option.selected = true;
      select.append(option);
    });
    if (!items.length && required) {
      const option = document.createElement('option');
      option.textContent = 'Chưa có dữ liệu — hãy tạo danh mục trước';
      option.disabled = true;
      select.append(option);
    }
    select.disabled = !items.length && required;
    if (key === 'lecturer_id' && resourceSelect.value === 'assignments') filterAssignmentCourses();
    if (key === 'course_id' && resourceSelect.value === 'assignments') filterAssignmentCourses();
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
    if (resourceSelect.value === 'assignments' && ['lecturer_id', 'course_id'].includes(key)) {
      filterAssignmentCourses();
    }
  }
}

function filterAssignmentCourses() {
  const lecturerSelect = form.elements.namedItem('lecturer_id');
  const courseSelect = form.elements.namedItem('course_id');
  if (!lecturerSelect || !courseSelect || !lecturerSelect.value) return;
  [...courseSelect.options].forEach((option) => {
    if (!option.value) return;
    option.hidden = option.dataset.lecturerId !== lecturerSelect.value;
  });
  if (courseSelect.selectedOptions[0]?.hidden) courseSelect.value = '';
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
  if (resource === 'accounts' && body.role !== 'student') {
    delete body.class_code;
    delete body.class_name;
    delete body.academic_year;
  }
  form.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => { body[checkbox.name] = checkbox.checked; });
  form.querySelectorAll('select[multiple]').forEach((select) => {
    body[select.name] = [...select.selectedOptions].map((option) => option.value);
  });
  let endpoint = `/api/admin/${resource}`;
  let method = editingId ? 'PUT' : 'POST';
  if (resource === 'assignments') endpoint = '/api/admin/assignments';
  if (resource === 'surveys') {
    body.starts_at = new Date(body.starts_at).toISOString();
    body.ends_at = new Date(body.ends_at).toISOString();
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
    const response = await App.api(endpoint);
    const items = resource === 'policy' ? [response.policy] : response.items;
    const columns = resource === 'policy' ? ['scope', 'max_submissions', 'allow_revisions', 'min_report_responses'] :
      resource === 'accounts' ? ['institutional_code', 'full_name', 'department', 'email', 'role', 'phone_number', 'phone_verified', 'is_active'] :
      resource === 'student-users' ? ['institutional_code', 'full_name', 'class_name', 'department', 'email', 'is_active'] :
      resource === 'lecturer-users' ? ['institutional_code', 'full_name', 'department', 'email', 'is_active'] :
      resource === 'lecturers' ? ['lecturer_code', 'full_name', 'department', 'email'] :
      resource === 'courses' ? ['code', 'title', 'description', 'lecturer_name'] :
      resource === 'assignments' ? ['lecturer_code', 'lecturer_name', 'course_title', 'class_name', 'academic_year', 'semester'] :
      resource === 'surveys' ? ['lecturer_code', 'title', 'course_title', 'class_name', 'status', 'ends_at'] :
      resource === 'enrollments' ? ['student_code', 'full_name', 'email', 'class_name'] :
      resource === 'questions' ? ['text', 'department', 'question_type', 'is_active'] :
      resource === 'lecturer-questions' ? ['lecturer_code', 'lecturer_name', 'course_title', 'class_name', 'text', 'is_active'] :
      resource === 'classes' ? ['code', 'name', 'academic_year'] :
      (fieldSets[resource] || []).map((field) => field.key);
    const labels = { institutional_code: 'Mã số', student_code: 'Mã số sinh viên', lecturer_code: 'Mã số giảng viên', full_name: 'Họ và tên', department: 'Khoa', email: 'Email', code: 'Mã', title: 'Tên', description: 'Mô tả', lecturers: 'Giảng viên giảng dạy', lecturer_name: 'Giảng viên giảng dạy', name: 'Tên lớp', academic_year: 'Năm học', semester: 'Học kỳ', text: 'Nội dung câu hỏi', question_type: 'Hình thức trả lời', is_active: 'Hoạt động', is_required: 'Bắt buộc', role: 'Vai trò', lecturer_id: 'Giảng viên', course_title: 'Học phần', class_name: 'Lớp', status: 'Trạng thái', ends_at: 'Hạn kết thúc', class_id: 'Lớp', scope: 'Phạm vi', max_submissions: 'Số lần gửi tối đa', allow_revisions: 'Cho phép chỉnh sửa', min_report_responses: 'Ngưỡng báo cáo', phone_number: 'Điện thoại khôi phục', phone_verified: 'Đã xác minh điện thoại' };
    const header = document.createElement('tr');
    [...columns.map((key) => labels[key] || key), 'Thao tác'].forEach((text) => {
      const th = document.createElement('th');
      th.textContent = text;
      header.append(th);
    });
    head.append(header);
    items.forEach((item) => {
      const row = document.createElement('tr');
      columns.forEach((key) => {
        const cell = document.createElement('td');
        let value = item[key];
        if (key === 'is_active') value = item.is_active ? 'Đang hoạt động' : 'Đã khóa';
        if (key === 'phone_verified') value = item.phone_verified ? 'Đã xác minh' : 'Chưa xác minh';
        if (key === 'allow_revisions') value = item.allow_revisions ? 'Có' : 'Không';
        if (key === 'status' && item.is_continuous) value = 'Đang mở liên tục';
        if (key === 'ends_at' && item.is_continuous) value = 'Không giới hạn';
        if (key === 'is_required') value = item.is_required ? 'Có' : 'Không';
        if (key === 'scope') value = item.scope === 'survey' ? 'Theo từng khảo sát' : 'Theo phân công và học kỳ';
        if (key === 'role') value = ({ admin: 'Quản trị viên', lecturer: 'Giảng viên', student: 'Sinh viên' })[value] || value;
        if (key === 'question_type') value = value === 'text' ? 'Nhập liệu (không bắt buộc)' : 'Thang điểm 1–5 (bắt buộc)';
        if (['institutional_code', 'student_code', 'lecturer_code'].includes(key) && !value) {
          value = key === 'institutional_code' && item.role === 'admin' ? '—' : 'Chưa cập nhật';
        }
        cell.textContent = value ?? '—';
        row.append(cell);
      });
      const actions = document.createElement('td');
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
        if (item.is_continuous) {
          actions.textContent = 'Tự động mở';
        } else {
          actions.append(makeActionButton(item.status === 'open' ? 'Đóng' : 'Mở', item.status === 'open' ? 'btn-outline-danger' : 'btn-outline-success', async () => {
            const status = item.status === 'open' ? 'closed' : 'open';
            const result = await App.api(`/api/admin/surveys/${item.id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
            await loadList();
            return result;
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
      button.disabled = false;
    }
  });
  return button;
}
