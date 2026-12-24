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
  const { surveys } = await App.api('/api/surveys/available');
  const list = document.getElementById('survey-list');
  if (!surveys.length) {
    const empty = document.createElement('div');
    empty.className = 'col-12';
    empty.innerHTML = '<div class="panel text-secondary">Chưa có câu hỏi khảo sát hoạt động cho các học phần thuộc lớp bạn đã ghi danh.</div>';
    list.append(empty);
    return;
  }
  for (const survey of surveys) {
    const col = document.createElement('div');
    col.className = 'col-md-6 col-xl-4';
    const card = document.createElement('article');
    card.className = 'panel survey-card';
    const title = document.createElement('h3');
    title.className = 'h5';
    title.textContent = survey.title;
    const detail = document.createElement('p');
    detail.className = 'text-secondary';
    detail.textContent = `${survey.course_title} · ${survey.lecturer_name} · ${survey.class_name}`;
    const status = document.createElement('p');
    status.className = survey.submitted ? 'text-success small' : 'text-secondary small';
    status.textContent = survey.continuous
      ? `Khảo sát luôn mở · ${survey.attemptsUsed} / ${survey.maxSubmissions} lượt đã gửi · còn ${survey.attemptsRemaining} lượt`
      : `${survey.attemptsUsed} / ${survey.maxSubmissions} lượt đã gửi · còn ${survey.attemptsRemaining} lượt · hạn ${formatDate(survey.ends_at)}`;
    card.append(title, detail, status);
    if (survey.attemptsRemaining > 0) {
      const link = document.createElement('a');
      link.className = 'btn btn-primary btn-sm';
      link.href = `/main/evaluate.html?id=${encodeURIComponent(survey.id)}`;
      link.textContent = survey.submitted ? 'Chỉnh sửa đánh giá' : 'Đánh giá ngay';
      card.append(link);
    }
    col.append(card);
    list.append(col);
  }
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
  return new Date(value).toLocaleDateString('vi-VN');
}
