(() => {
  const lecturerStats = document.getElementById('lecturer-stats');
  if (!lecturerStats) return;

  const state = { assignments: [], surveys: [], charts: {} };
  const palette = ['#174a7e', '#2b8a70', '#e6a23c', '#a14f76', '#6574cd', '#4d9fbd'];
  let surveyRefreshInProgress = false;

  async function init() {
    try {
      const { user } = await App.api('/api/auth/me');
      if (user.role !== 'lecturer') {
        window.location.replace('/');
        return;
      }
      document.getElementById('lecturer-name').textContent = user.name || user.email;
      bindEvents();
      await Promise.all([loadAssignments(), loadSurveys()]);
      populateFilters();
      renderSurveys();
      await Promise.all([loadAnalytics(), loadCourseAverages()]);
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        window.location.replace('/main/login.html');
      } else {
        showError(error);
      }
    }
  }

  function showError(error) {
    App.showAlert(error.message || 'Không thể tải dữ liệu. Vui lòng thử lại.', 'danger');
  }

  async function loadAssignments() {
    const result = await App.api('/api/lecturer/assignments');
    state.assignments = result.assignments;
  }

  async function loadSurveys() {
    const result = await App.api('/api/lecturer/surveys');
    state.surveys = result.surveys;
  }

  function addOption(select, value, label) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.append(option);
  }

  function populateFilters() {
    const courses = [...new Map(state.assignments.map((item) => [item.courseId, item])).values()];
    const courseFilter = document.getElementById('filter-course');
    for (const assignment of courses) {
      const label = `${assignment.courseCode} - ${assignment.courseName}`;
      addOption(courseFilter, assignment.courseId, label);
    }
    populateSurveyFilters();
    const years = [...new Set(state.assignments.map((item) => item.academicYear).filter(Boolean))];
    const semesters = [...new Set(state.assignments.map((item) => item.semester).filter(Boolean))];
    years.sort((a, b) => b.localeCompare(a)).forEach((value) => addOption(document.getElementById('filter-year'), value, value));
    semesters.sort().forEach((value) => addOption(document.getElementById('filter-semester'), value, value));
  }

  function populateSurveyFilters() {
    const surveyFilter = document.getElementById('filter-survey');
    const selectedSurveyId = surveyFilter.value;
    surveyFilter.replaceChildren(new Option('Tất cả đợt đánh giá', ''));
    for (const survey of state.surveys) {
      const assignment = state.assignments.find((entry) => entry.assignmentId === survey.assignmentId);
      const course = assignment
        ? `${assignment.courseCode} · ${assignment.courseName} (${assignment.className}, ${assignment.academicYear}, ${assignment.semester})`
        : 'Phân công của bạn';
      const label = `${survey.title} · ${course} · ${surveyStatusLabel(survey)}`;
      addOption(surveyFilter, survey.id, label);
    }
    if ([...surveyFilter.options].some((option) => option.value === selectedSurveyId)) {
      surveyFilter.value = selectedSurveyId;
    }
  }

  function renderSurveys() {
    const list = document.getElementById('lecturer-survey-list');
    const summary = document.getElementById('lecturer-survey-summary');
    list.replaceChildren();
    const openCount = state.surveys.filter(surveyIsOpen).length;
    const assignmentsWithoutSurveys = state.assignments.filter((assignment) =>
      !state.surveys.some((survey) => survey.assignmentId === assignment.assignmentId));
    summary.textContent = `${state.assignments.length} phân công · ${state.surveys.length} khảo sát · ${openCount} đang mở.`;
    if (!state.assignments.length) {
      const empty = document.createElement('div');
      empty.className = 'col-12';
      empty.textContent = 'Chưa có học phần nào được phân công cho bạn.';
      list.append(empty);
      return;
    }

    for (const survey of state.surveys) {
      const assignment = state.assignments.find((entry) => entry.assignmentId === survey.assignmentId);
      const column = document.createElement('div');
      column.className = 'col-md-6 col-xl-4';
      const card = document.createElement('article');
      card.className = 'panel h-100';
      const heading = document.createElement('div');
      heading.className = 'd-flex justify-content-between align-items-start gap-2';
      const title = document.createElement('h3');
      title.className = 'h6 mb-2';
      title.textContent = survey.title;
      const badge = document.createElement('span');
      badge.className = `badge ${surveyBadgeClass(survey)}`;
      badge.textContent = surveyStatusLabel(survey);
      heading.append(title, badge);
      const details = document.createElement('p');
      details.className = 'small text-secondary mb-2';
      details.textContent = assignment
        ? `${assignment.courseCode} · ${assignment.courseName} · ${assignment.className} · ${assignment.academicYear} / ${assignment.semester}`
        : 'Phân công giảng dạy của bạn';
      const dates = document.createElement('p');
      dates.className = 'small text-secondary mb-0';
      dates.textContent = survey.continuous
        ? `Khảo sát liên tục · bắt đầu ${formatSurveyDate(survey.startsAt)}`
        : `${formatSurveyDate(survey.startsAt)} – ${formatSurveyDate(survey.endsAt)}`;
      const statusDetail = document.createElement('p');
      statusDetail.className = 'small text-secondary mt-2 mb-0';
      statusDetail.textContent = surveyStatusDetail(survey);
      const resultsButton = document.createElement('button');
      resultsButton.type = 'button';
      resultsButton.className = 'btn btn-outline-primary btn-sm mt-3';
      resultsButton.dataset.surveyResults = survey.id;
      resultsButton.textContent = 'Xem kết quả tổng hợp';
      card.append(heading, details, dates, statusDetail, resultsButton);
      column.append(card);
      list.append(column);
    }
    assignmentsWithoutSurveys.forEach((assignment) => {
      const column = document.createElement('div');
      column.className = 'col-md-6 col-xl-4';
      const card = document.createElement('article');
      card.className = 'panel h-100';
      const heading = document.createElement('div');
      heading.className = 'd-flex justify-content-between align-items-start gap-2';
      const title = document.createElement('h3');
      title.className = 'h6 mb-2';
      title.textContent = `${assignment.courseCode} · ${assignment.courseName}`;
      const badge = document.createElement('span');
      badge.className = 'badge text-bg-secondary';
      badge.textContent = 'Không mở';
      heading.append(title, badge);
      const details = document.createElement('p');
      details.className = 'small text-secondary mb-2';
      details.textContent = `${assignment.className} · ${assignment.academicYear} / ${assignment.semester}`;
      const empty = document.createElement('p');
      empty.className = 'small text-secondary mb-0';
      empty.textContent = 'Chưa tạo khảo sát.';
      card.append(heading, details, empty);
      column.append(card);
      list.append(column);
    });
  }

  function surveyStatusLabel(survey) {
    return surveyIsOpen(survey) ? 'Đang mở' : 'Không mở';
  }

  function surveyIsOpen(survey) {
    const now = Date.now();
    return survey.status !== 'closed' && new Date(survey.startsAt).getTime() <= now &&
      new Date(survey.endsAt).getTime() >= now;
  }

  function surveyStatusDetail(survey) {
    if (survey.status === 'closed') return 'Đã đóng bởi quản trị viên';
    if (new Date(survey.startsAt).getTime() > Date.now()) return 'Chưa đến thời gian bắt đầu';
    if (new Date(survey.endsAt).getTime() < Date.now()) return 'Đã qua thời gian kết thúc';
    if (survey.status === 'draft') return 'Bản nháp';
    return 'Đang nhận đánh giá';
  }

  function surveyBadgeClass(survey) {
    return surveyIsOpen(survey) ? 'text-bg-success' : 'text-bg-secondary';
  }

  function formatSurveyDate(value) {
    return App.formatDateTime(value);
  }

  function bindEvents() {
    const refreshSurveys = async (showBusy = false) => {
      if (document.hidden || surveyRefreshInProgress) return;
      surveyRefreshInProgress = true;
      const button = document.getElementById('refresh-lecturer-surveys');
      if (showBusy) App.setBusy(button, true, 'Đang cập nhật…');
      try {
        await loadSurveys();
        populateSurveyFilters();
        renderSurveys();
      } catch (error) {
        showError(error);
      } finally {
        if (showBusy) App.setBusy(button, false);
        surveyRefreshInProgress = false;
      }
    };
    document.getElementById('refresh-lecturer-surveys').addEventListener('click', () => refreshSurveys(true));
    document.getElementById('lecturer-survey-list').addEventListener('click', (event) => {
      const button = event.target.closest('[data-survey-results]');
      if (button) showSurveyResults(button.dataset.surveyResults);
    });
    window.addEventListener('focus', refreshSurveys);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshSurveys();
    });
    window.setInterval(refreshSurveys, 10000);
    ['filter-course', 'filter-year', 'filter-semester', 'filter-survey'].forEach((id) => {
      document.getElementById(id).addEventListener('change', () => {
        loadAnalytics();
        if (id !== 'filter-survey') loadCourseAverages();
      });
    });
  }

  function showSurveyResults(surveyId) {
    const survey = state.surveys.find((entry) => entry.id === surveyId);
    const assignment = state.assignments.find((entry) => entry.assignmentId === survey?.assignmentId);
    if (!survey || !assignment) return;
    document.getElementById('filter-course').value = assignment.courseId;
    document.getElementById('filter-year').value = assignment.academicYear;
    document.getElementById('filter-semester').value = assignment.semester;
    document.getElementById('filter-survey').value = survey.id;
    loadAnalytics();
    loadCourseAverages();
    document.getElementById('course-evaluations').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function selectedFilters() {
    const params = new URLSearchParams();
    const filters = {
      courseId: 'filter-course',
      academicYear: 'filter-year',
      semester: 'filter-semester',
      surveyId: 'filter-survey'
    };
    for (const [key, id] of Object.entries(filters)) {
      const value = document.getElementById(id).value;
      if (value) params.set(key, value);
    }
    return params.toString();
  }

  async function loadAnalytics() {
    const query = selectedFilters();
    try {
      const result = await App.api(`/api/lecturer/analytics${query ? `?${query}` : ''}`);
      renderAnalytics(result);
    } catch (error) {
      showError(error);
    }
  }

  async function loadCourseAverages() {
    const params = new URLSearchParams();
    const filters = {
      courseId: 'filter-course',
      academicYear: 'filter-year',
      semester: 'filter-semester'
    };
    for (const [key, id] of Object.entries(filters)) {
      const value = document.getElementById(id).value;
      if (value) params.set(key, value);
    }
    try {
      const result = await App.api(`/api/reports?${params.toString()}`);
      renderCourseAverages(result.courseAverages || []);
    } catch (error) {
      document.getElementById('cohort-average-note').textContent = error.message;
      document.getElementById('cohort-empty').textContent = 'Không thể tải kết quả tổng hợp.';
      showChartOrEmpty('cohort', false);
      destroyChart('cohort');
      showError(error);
    }
  }

  function statCard(label, value, note) {
    const col = document.createElement('div');
    col.className = 'col-12 col-sm-6 col-xl-3';
    const card = document.createElement('article');
    card.className = 'panel h-100';
    const title = document.createElement('p');
    title.className = 'small text-secondary mb-1';
    title.textContent = label;
    const amount = document.createElement('p');
    amount.className = 'display-6 fw-semibold mb-1';
    amount.textContent = value;
    const detail = document.createElement('p');
    detail.className = 'small text-secondary mb-0';
    detail.textContent = note;
    card.append(title, amount, detail);
    col.append(card);
    return col;
  }

  function renderAnalytics(result) {
    lecturerStats.replaceChildren(
      statCard('Môn học được phân công', String(result.summary.courseCount), 'Trong bộ lọc hiện tại'),
      statCard('Lớp học phần', String(result.summary.assignmentCount), 'Trong bộ lọc hiện tại'),
      statCard('Lượt đánh giá hợp lệ', String(result.summary.responseCount), 'Đã áp dụng ngưỡng riêng tư'),
      statCard('Tỷ lệ phản hồi', result.summary.responseRate == null ? '—' : `${result.summary.responseRate.toFixed(2)}%`, `${result.summary.eligibleStudents} lượt sinh viên đủ điều kiện`),
      statCard('Điểm trung bình chung', result.summary.averageScore == null ? '—' : result.summary.averageScore.toFixed(2), 'Thang điểm 1–5')
    );

    const criteria = result.criteria || [];
    const ratingDistribution = result.ratingDistribution || [0, 0, 0, 0, 0];
    const hasRatings = ratingDistribution.some((count) => count > 0);
    showChartOrEmpty('criteria', criteria.length > 0);
    showChartOrEmpty('rating', hasRatings);
    if (criteria.length) {
      drawChart('criteria', 'bar', criteria.map((item) => item.label), [{
        label: 'Điểm trung bình',
        data: criteria.map((item) => item.averageScore),
        backgroundColor: palette[0],
        borderRadius: 5
      }], { indexAxis: 'y', scales: { x: { min: 0, max: 5, ticks: { stepSize: 1 } } } });
    } else destroyChart('criteria');
    if (hasRatings) {
      drawChart('rating', 'doughnut', ['1', '2', '3', '4', '5'], [{
        data: ratingDistribution,
        backgroundColor: palette.slice(0, 5),
        borderWidth: 0
      }], { plugins: { legend: { position: 'bottom' } } });
    } else destroyChart('rating');
    const summary = document.getElementById('course-summary');
    summary.replaceChildren();
    if (result.groups.length) {
      result.groups.slice(0, 3).forEach((group) => {
        summary.append(statCard(`${group.courseCode} · ${group.className}`, group.averageScore == null ? '—' : group.averageScore.toFixed(2), `${group.responseCount} lượt đánh giá`));
      });
    } else {
      const empty = document.createElement('div');
      empty.className = 'col-12 text-secondary';
      empty.textContent = 'Chưa có đợt đánh giá đạt ngưỡng để hiển thị.';
      summary.append(empty);
    }
    renderComparison(result.comparison || []);
    document.getElementById('feedback-note').textContent = result.feedbackCount
      ? `${result.feedbackCount} nhận xét đã được ghi nhận. Nội dung phản hồi cá nhân không được hiển thị trong cổng giảng viên.`
      : 'Chưa có nhận xét đạt ngưỡng để hiển thị.';
  }

  function showChartOrEmpty(name, hasData) {
    document.getElementById(`${name}-empty`).classList.toggle('d-none', hasData);
    document.getElementById(`${name}-chart-wrap`).classList.toggle('d-none', !hasData);
  }

  function destroyChart(name) {
    state.charts[name]?.destroy();
    delete state.charts[name];
  }

  function drawChart(name, type, labels, datasets, options = {}) {
    destroyChart(name);
    const canvas = document.getElementById(`${name}-chart`);
    state.charts[name] = new Chart(canvas, {
      type,
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: type !== 'bar', position: 'bottom' } },
        ...options
      }
    });
  }

  function renderComparison(comparison) {
    const table = document.getElementById('comparison-table');
    const hasData = comparison.length > 0;
    document.getElementById('comparison-empty').classList.toggle('d-none', hasData);
    document.getElementById('comparison-chart-wrap').classList.toggle('d-none', !hasData);
    table.replaceChildren();
    if (!hasData) {
      destroyChart('comparison');
      return;
    }
    for (const course of comparison) {
      const row = document.createElement('tr');
      [
        course.courseCode,
        course.courseName,
        `${course.academicYear} / ${course.semester}`,
        String(course.responseCount),
        course.averageScore == null ? '—' : course.averageScore.toFixed(2),
        course.criteria.map((criterion) => `${criterion.label}: ${criterion.averageScore.toFixed(2)}`).join(' · ')
      ].forEach((value) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      });
      table.append(row);
    }
    drawChart('comparison', 'bar', comparison.map((course) => course.courseCode), [{
      label: 'Điểm trung bình',
      data: comparison.map((course) => course.averageScore),
      backgroundColor: comparison.map((_, index) => palette[index % palette.length]),
      borderRadius: 5
    }], { scales: { y: { min: 0, max: 5, ticks: { stepSize: 1 } } } });
  }

  function renderCourseAverages(rows) {
    const table = document.getElementById('cohort-average-table');
    const visibleRows = rows.filter((row) => row.average !== null);
    const hasVisibleRows = visibleRows.length > 0;
    const note = document.getElementById('cohort-average-note');
    const empty = document.getElementById('cohort-empty');
    table.replaceChildren();
    note.textContent = 'Điểm trung bình được tính từ các câu hỏi thang điểm 1–5. Các phiếu riêng lẻ không hiển thị tên hoặc mã sinh viên.';
    empty.textContent = rows.length
      ? 'Có phản hồi nhưng chưa có câu trả lời thang điểm 1–5 để tính trung bình.'
      : 'Chưa có đánh giá phù hợp với học phần/lớp được phân công.';
    showChartOrEmpty('cohort', hasVisibleRows);
    if (hasVisibleRows) {
      drawChart('cohort', 'bar', visibleRows.map((row) =>
        `${row.courseCode} · ${row.lecturer} · ${row.studentDepartment}`), [{
        label: 'Điểm trung bình (1–5)',
        data: visibleRows.map((row) => row.average),
        backgroundColor: visibleRows.map((_, index) => palette[index % palette.length]),
        borderRadius: 5
      }], { scales: { y: { min: 0, max: 5, ticks: { stepSize: 1 } } } });
    } else {
      destroyChart('cohort');
    }
    rows.forEach((row) => {
      const tr = document.createElement('tr');
      [
        `${row.courseCode} · ${row.course}`,
        row.lecturer,
        row.studentDepartment,
        String(row.responses),
        row.average === null ? '—' : Number(row.average).toFixed(2)
      ].forEach((value) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        tr.append(cell);
      });
      const responsesCell = document.createElement('td');
      if (row.anonymousResponses?.length) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = `Xem ${row.anonymousResponses.length} phiếu`;
        const list = document.createElement('ul');
        list.className = 'list-group list-group-flush mt-2';
        row.anonymousResponses.forEach((response) => {
          const item = document.createElement('li');
          item.className = 'list-group-item px-0';
          item.textContent = `${response.label} · ${Number(response.average).toFixed(2)} / 5`;
          list.append(item);
        });
        details.append(summary, list);
        responsesCell.append(details);
      } else {
        responsesCell.textContent = 'Chưa có điểm thang 1–5';
      }
      tr.append(responsesCell);
      table.append(tr);
    });
  }

  init();
})();
