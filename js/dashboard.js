document.addEventListener('DOMContentLoaded', async () => {
  try {
    const user = await App.currentUser();
    if (!user) return;
    if (user.role === 'lecturer') {
      window.location.replace('/main/lecturer.html');
      return;
    }
    document.getElementById('user-name').textContent = user.name;
    document.getElementById('user-greeting').textContent = `${user.name} · ${roleName(user.role)}`;
    document.getElementById('reports-link').classList.remove('d-none');
    if (user.role === 'admin') {
      document.getElementById('admin-link').classList.remove('d-none');
      document.getElementById('manage-button').classList.remove('d-none');
      document.getElementById('stat-average-column').classList.add('d-none');
      document.getElementById('overview-average-column').classList.add('d-none');
      document.getElementById('rating-distribution-column').classList.add('d-none');
    }
    if (user.role === 'student') {
      document.getElementById('student-profile-link').classList.remove('d-none');
      document.getElementById('overview-section').classList.add('d-none');
      document.getElementById('charts-section').classList.add('d-none');
      document.getElementById('student-section').classList.remove('d-none');
      document.getElementById('dashboard-description').textContent = 'Chia sẻ phản hồi để góp phần nâng cao chất lượng giảng dạy.';
      await loadSurveys();
      return;
    }
    await loadOverview();
    await loadCharts(user.role);
  } catch (error) {
    App.showAlert(error.message);
  }
});

let studentCourses = [];
let studentMajor = null;
let studentCatalogEventsBound = false;
let studentCatalogRefreshInProgress = false;

function roleName(role) {
  return ({ admin: 'Quản trị viên', lecturer: 'Giảng viên', student: 'Sinh viên' })[role] || role;
}

async function loadOverview() {
  const data = await App.api('/api/overview');
  const values = {
    'stat-courses': data.courses,
    'stat-classes': data.classes,
    'stat-lecturers': data.lecturers,
    'stat-students': data.students,
    'stat-surveys': data.activeSurveys,
    'stat-responses': data.responses
  };
  Object.entries(values).forEach(([id, value]) => {
    document.getElementById(id).textContent = value ?? '—';
  });
  document.getElementById('stat-average').textContent = data.averageScore === null ? '—' : Number(data.averageScore).toFixed(2);
}

async function loadSurveys() {
  if (studentCatalogRefreshInProgress) return;
  if (!studentCatalogEventsBound) {
    document.getElementById('survey-search').addEventListener('input', renderStudentSurveys);
    document.getElementById('refresh-student-catalog').addEventListener('click', loadSurveys);
    const refreshWhenVisible = () => {
      if (!document.hidden) loadSurveys();
    };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    window.setInterval(refreshWhenVisible, 10000);
    studentCatalogEventsBound = true;
  }
  studentCatalogRefreshInProgress = true;
  try {
    const { major, courses } = await App.api('/api/student/catalog');
    studentMajor = major;
    studentCourses = courses;
    App.showAlert('');
    renderStudentSurveys();
  } catch (error) {
    App.showAlert(error.message);
  } finally {
    studentCatalogRefreshInProgress = false;
  }
}

function renderStudentSurveys() {
  const list = document.getElementById('survey-list');
  const query = document.getElementById('survey-search').value.trim().toLocaleLowerCase('vi');
  const summary = document.getElementById('student-survey-summary');
  list.replaceChildren();
  if (!studentMajor) {
    summary.textContent = 'Chưa xác định được chuyên ngành từ hồ sơ tài khoản.';
    const empty = document.createElement('div');
    empty.className = 'col-12';
    const message = document.createElement('div');
    message.className = 'panel text-secondary';
    message.textContent = 'Giá trị Khoa trong hồ sơ cần trùng tên hoặc mã một chuyên ngành TVU. Vui lòng liên hệ quản trị viên để cập nhật.';
    empty.append(message);
    list.append(empty);
    return;
  }
  const surveyCount = studentCourses.reduce((count, course) => count + course.surveys.length, 0);
  const matchingCourses = studentCourses.filter((course) => {
    const courseText = `${course.code} ${course.title} ${studentMajor.title}`.toLocaleLowerCase('vi');
    const surveyText = course.surveys.map((survey) =>
      `${survey.title} ${survey.lecturer_name} ${survey.class_name}`).join(' ').toLocaleLowerCase('vi');
    return !query || courseText.includes(query) || surveyText.includes(query);
  }).sort((left, right) => {
    const leftOpen = left.surveys.some((survey) => survey.is_open);
    const rightOpen = right.surveys.some((survey) => survey.is_open);
    if (leftOpen !== rightOpen) return leftOpen ? -1 : 1;
    return `${left.code} ${left.title}`.localeCompare(`${right.code} ${right.title}`, 'vi');
  });
  summary.textContent = `${studentMajor.code ? `${studentMajor.code} · ` : ''}${studentMajor.title} · ${studentCourses.length} học phần · ${surveyCount} khảo sát${query ? ` · ${matchingCourses.length} học phần phù hợp` : ''}.`;
  if (!matchingCourses.length) {
    const empty = document.createElement('div');
    empty.className = 'col-12';
    empty.textContent = studentCourses.length
      ? 'Không tìm thấy học phần hoặc khảo sát phù hợp.'
      : 'Chưa có học phần nào được liên kết với chuyên ngành này.';
    list.append(empty);
    return;
  }
  for (const course of matchingCourses) {
    const col = document.createElement('div');
    col.className = 'col-md-6 col-xl-4';
    const card = document.createElement('article');
    card.className = 'panel survey-card';
    const title = document.createElement('h3');
    title.className = 'h5';
    title.textContent = `${course.code} · ${course.title}`;
    card.append(title);
    const surveys = course.surveys.filter((survey) => {
      if (!query) return true;
      return `${survey.title} ${survey.lecturer_name} ${survey.class_name}`
        .toLocaleLowerCase('vi').includes(query) ||
        `${course.code} ${course.title}`.toLocaleLowerCase('vi').includes(query);
    }).sort((left, right) => {
      if (left.is_open !== right.is_open) return left.is_open ? -1 : 1;
      if (left.review_available !== right.review_available) return left.review_available ? 1 : -1;
      return new Date(right.starts_at || 0) - new Date(left.starts_at || 0);
    });
    if (!surveys.length) {
      const empty = document.createElement('p');
      empty.className = 'small text-secondary mb-0';
      empty.textContent = 'Chưa tạo đợt khảo sát · Trạng thái: Không mở.';
      card.append(empty);
      appendCourseQuestionPreview(card, course.preview_questions || []);
    }
    for (const survey of surveys) {
      const surveyCard = document.createElement('div');
      surveyCard.className = 'border-top mt-3 pt-3';
      const surveyHeading = document.createElement('div');
      surveyHeading.className = 'd-flex justify-content-between align-items-start gap-2';
      const surveyTitle = document.createElement('h4');
      surveyTitle.className = 'h6 mb-2';
      surveyTitle.textContent = survey.title;
      const status = document.createElement('span');
      status.className = `badge ${survey.is_open ? 'text-bg-success' : 'text-bg-secondary'}`;
      status.textContent = survey.is_open ? 'Đang mở' : 'Không mở';
      surveyHeading.append(surveyTitle, status);
      const detail = document.createElement('p');
      detail.className = 'small text-secondary mb-2';
      detail.textContent = `${survey.lecturer_name} · ${survey.class_name} · ${survey.academic_year} / ${survey.semester}`;
      const dates = document.createElement('p');
      dates.className = 'small text-secondary mb-2';
      dates.textContent = survey.continuous
        ? 'Khảo sát liên tục'
        : `${formatDateTime(survey.starts_at)} – ${formatDateTime(survey.ends_at)}`;
      const activity = document.createElement('p');
      activity.className = 'small text-secondary mb-2';
      activity.textContent = survey.review_available
        ? survey.submitted
          ? 'Khảo sát đã kết thúc · bạn có thể xem lại câu trả lời và kết quả.'
          : 'Khảo sát đã kết thúc · có thể xem lại nội dung và kết quả.'
        : survey.is_open
        ? `${survey.attemptsUsed}/${survey.maxSubmissions} lượt gửi${survey.attemptsRemaining ? ` · còn ${survey.attemptsRemaining}` : ''}`
        : 'Chỉ xem trước · chưa thể gửi đánh giá.';
      const link = document.createElement('a');
      link.className = survey.can_submit ? 'btn btn-primary btn-sm' : 'btn btn-outline-secondary btn-sm';
      link.href = `/main/evaluate.html?id=${encodeURIComponent(survey.id)}`;
      link.textContent = survey.review_available
        ? 'Xem lại khảo sát'
        : survey.can_submit
        ? 'Đánh giá'
        : 'Xem khảo sát';
      surveyCard.append(surveyHeading, detail, dates, activity, link);
      card.append(surveyCard);
    }
    col.append(card);
    list.append(col);
  }
}

function appendCourseQuestionPreview(card, questions) {
  const details = document.createElement('details');
  details.className = 'border-top mt-3 pt-3';
  const summary = document.createElement('summary');
  summary.className = 'fw-semibold';
  summary.textContent = 'Xem trước bộ câu hỏi';
  details.append(summary);
  if (!questions.length) {
    const note = document.createElement('p');
    note.className = 'small text-secondary mt-2 mb-0';
    note.textContent = 'Chưa có câu hỏi đang hoạt động cho học phần này.';
    details.append(note);
  } else {
    const list = document.createElement('ol');
    list.className = 'small ps-3 mt-2 mb-0';
    questions.forEach((question) => {
      const item = document.createElement('li');
      item.className = 'mb-2';
      item.textContent = `${question.text}${question.required ? ' *' : ''}`;
      list.append(item);
    });
    details.append(list);
  }
  card.append(details);
}

function formatDateTime(value) {
  return App.formatDateTime(value);
}

async function loadCharts(role) {
  const { reports } = await App.api('/api/reports');
  if (role === 'admin') {
    renderAdminEvaluationReports(reports);
    const { lecturers } = await App.api('/api/reports/lecturers');
    renderAdminLecturers(lecturers);
    return;
  }
  if (!window.Chart) return;
  const scores = new Map();
  const lecturers = new Map();
  const distribution = [0, 0, 0, 0, 0];
  for (const report of reports) {
    for (const question of report.questions) {
      if (question.average === null) continue;
      const ratingCount = question.distribution.reduce((total, count) => total + count, 0);
      if (!ratingCount) continue;
      const current = scores.get(question.text) || { total: 0, count: 0 };
      current.total += question.average * ratingCount;
      current.count += ratingCount;
      scores.set(question.text, current);
      question.distribution.forEach((count, index) => { distribution[index] += count; });
    }
    if (!lecturers.has(report.lecturer)) lecturers.set(report.lecturer, { total: 0, count: 0 });
    const lecturer = lecturers.get(report.lecturer);
    for (const question of report.questions) {
      if (question.average === null) continue;
      const ratingCount = question.distribution.reduce((total, count) => total + count, 0);
      lecturer.total += question.average * ratingCount;
      lecturer.count += ratingCount;
    }
  }
  const entries = [...scores.entries()].slice(0, 12);
  if (!entries.length) {
    document.getElementById('overview-chart').replaceWith(emptyChartMessage('Chưa có dữ liệu đánh giá để hiển thị.'));
    document.getElementById('rating-chart').replaceWith(emptyChartMessage('Chưa có dữ liệu.'));
    document.getElementById('lecturer-chart').replaceWith(emptyChartMessage('Chưa có dữ liệu.'));
    return;
  }
  new Chart(document.getElementById('overview-chart'), {
    type: 'bar',
    data: {
      labels: entries.map(([label]) => label),
      datasets: [{ label: 'Điểm trung bình (1–5)', data: entries.map(([, value]) => value.total / value.count), backgroundColor: '#3c8bc4', borderRadius: 6 }]
    },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 5, ticks: { stepSize: 1 } } }, plugins: { legend: { display: false } } }
  });
  new Chart(document.getElementById('rating-chart'), {
    type: 'doughnut',
    data: { labels: ['1', '2', '3', '4', '5'], datasets: [{ data: distribution, backgroundColor: ['#c94b4b', '#e08b55', '#e5c45d', '#6da9a2', '#3c8bc4'] }] },
    options: { responsive: true, maintainAspectRatio: false }
  });
  const lecturerEntries = [...lecturers.entries()].filter(([, value]) => value.count);
  new Chart(document.getElementById('lecturer-chart'), {
    type: 'bar',
    data: { labels: lecturerEntries.map(([name]) => name), datasets: [{ label: 'Điểm trung bình (1–5)', data: lecturerEntries.map(([, value]) => value.total / value.count), backgroundColor: '#3c8bc4', borderRadius: 6 }] },
    options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 5, ticks: { stepSize: 1 } } }, plugins: { legend: { display: false } } }
  });
  if (role === 'lecturer' && lecturerEntries.length === 1) {
    document.querySelector('#lecturer-chart').setAttribute('aria-label', `Điểm trung bình của ${lecturerEntries[0][0]}`);
  }
}

function renderAdminEvaluationReports(reports) {
  const section = document.getElementById('admin-evaluation-section');
  const summary = document.getElementById('admin-evaluation-summary');
  const list = document.getElementById('admin-evaluation-list');
  section.classList.remove('d-none');
  list.replaceChildren();
  summary.textContent = `${reports.length} kết quả khảo sát theo chuyên ngành. Hiển thị mọi số lượng phản hồi; danh tính sinh viên không được cung cấp.`;
  if (!reports.length) {
    const empty = document.createElement('article');
    empty.className = 'panel text-secondary';
    empty.textContent = 'Chưa có bài đánh giá nào được gửi.';
    list.append(empty);
    return;
  }

  reports.forEach((report) => {
    const panel = document.createElement('article');
    panel.className = 'panel d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-3';
    const description = document.createElement('div');
    const title = document.createElement('h3');
    title.className = 'h5 mb-2';
    title.textContent = report.title;
    const details = document.createElement('p');
    details.className = 'small text-secondary mb-2';
    details.textContent = [
      `${report.courseCode} · ${report.course}`,
      `Chuyên ngành sinh viên: ${report.studentDepartment}`,
      report.lecturer,
      report.academicYear,
      report.semester,
      formatDate(report.date)
    ].filter(Boolean).join(' · ');
    const count = document.createElement('p');
    count.className = 'small fw-semibold mb-0';
    count.textContent = `${report.responses} phản hồi`;
    description.append(title, details, count);
    const link = document.createElement('a');
    link.className = 'btn btn-outline-primary flex-shrink-0';
    link.href = `/main/reports.html?reportId=${encodeURIComponent(report.id)}`;
    link.textContent = 'Xem chi tiết';
    panel.append(description, link);
    list.append(panel);
  });
}

function renderAdminLecturers(lecturers) {
  const list = document.getElementById('lecturer-selector-list');
  list.replaceChildren();
  if (!lecturers.length) {
    const empty = document.createElement('p');
    empty.className = 'text-secondary mb-0';
    empty.textContent = 'Chưa có giảng viên.';
    list.append(empty);
    return;
  }
  lecturers.forEach((lecturer) => {
    const link = document.createElement('a');
    link.className = 'list-group-item list-group-item-action d-flex justify-content-between align-items-center gap-3';
    link.href = `/main/reports.html?lecturerId=${encodeURIComponent(lecturer.id)}`;
    const name = document.createElement('span');
    name.textContent = lecturer.full_name;
    const department = document.createElement('span');
    department.className = 'small text-secondary';
    department.textContent = lecturer.department || '';
    link.append(name, department);
    list.append(link);
  });
}

function emptyChartMessage(text) {
  const paragraph = document.createElement('p');
  paragraph.className = 'text-secondary text-center py-5';
  paragraph.textContent = text;
  return paragraph;
}

function formatDate(value) {
  return App.formatDate(value);
}
