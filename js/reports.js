const reportCharts = [];
const reportId = new URLSearchParams(window.location.search).get('reportId');
let reportUserRole = null;
document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('print-report').addEventListener('click', () => window.print());
  if (reportId) {
    document.title = 'Chi tiết đánh giá';
    document.getElementById('report-title').textContent = 'Chi tiết bài đánh giá';
    document.getElementById('report-filter-panel').classList.add('d-none');
    document.getElementById('course-average-panel').classList.add('d-none');
    document.getElementById('report-summary').classList.add('d-none');
  }
  document.getElementById('report-filter').addEventListener('submit', (event) => {
    event.preventDefault();
    loadReports();
  });
  document.getElementById('export-csv').addEventListener('click', exportCsv);
  document.getElementById('export-excel').addEventListener('click', exportExcel);
  try {
    const user = await App.currentUser();
    if (!user) return;
    reportUserRole = user.role;
    if (!['admin', 'lecturer'].includes(user.role)) {
      window.location.href = '/';
      return;
    }
    if (user.role === 'admin') {
      document.getElementById('lecturer-filter-wrap').classList.remove('d-none');
      const { lecturers } = await App.api('/api/reports/lecturers');
      const select = document.getElementById('lecturer-filter');
      lecturers.forEach((lecturer) => {
        const option = document.createElement('option');
        option.value = lecturer.id;
        option.textContent = `${lecturer.full_name} · ${lecturer.department}`;
        select.append(option);
      });
      const requestedLecturerId = new URLSearchParams(window.location.search).get('lecturerId');
      if (requestedLecturerId && [...select.options].some((option) => option.value === requestedLecturerId)) {
        select.value = requestedLecturerId;
      }
    }
    const { courses } = await App.api('/api/reports/courses');
    const courseSelect = document.getElementById('course-filter');
    courses.forEach((course) => {
      const option = document.createElement('option');
      option.value = course.id;
      option.textContent = `${course.code} · ${course.title}`;
      courseSelect.append(option);
    });
    await loadReports();
  } catch (error) {
    App.showAlert(error.message);
  }
});

async function loadReports() {
  const values = reportFilterValues();
  if (!values) {
    document.getElementById('report-filter').reportValidity();
    return;
  }
  const button = document.querySelector('#report-filter button[type="submit"]');
  App.setBusy(button, true, 'Đang lọc…');
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => { if (value) params.set(key, value); });
  if (reportId) params.set('reportId', reportId);
  try {
    if (reportUserRole === 'admin' && !values.lecturerId && !reportId) {
      document.getElementById('course-average-panel').classList.add('d-none');
      document.getElementById('report-summary').classList.remove('d-none');
      document.getElementById('report-summary').textContent = 'Chọn giảng viên để xem điểm trung bình và các báo cáo của giảng viên đó.';
      document.getElementById('report-list').replaceChildren();
      return;
    }
    if (!reportId) document.getElementById('course-average-panel').classList.remove('d-none');
    const { reports, courseAverages } = await App.api(`/api/reports?${params.toString()}`);
    renderReports(reports);
    renderCourseAverages(courseAverages || []);
  } catch (error) {
    App.showAlert(error.message);
  } finally {
    App.setBusy(button, false);
  }
}

async function exportExcel() {
  const button = document.getElementById('export-excel');
  const params = reportExportParams();
  if (!params) return;
  App.setBusy(button, true, 'Đang tạo Excel…');
  try {
    const response = await fetch(`/api/reports/export.xls?${params.toString()}`, { credentials: 'same-origin' });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || `Không thể tải báo cáo (${response.status}).`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'teaching-quality-report.xls';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    App.showAlert(error.message);
  } finally {
    App.setBusy(button, false);
  }
}

function reportExportParams() {
  const values = reportFilterValues();
  if (!values) {
    document.getElementById('report-filter').reportValidity();
    return null;
  }
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => { if (value) params.set(key, value); });
  return params;
}

function reportFilterValues() {
  const from = normalizeReportDate(document.getElementById('from-filter'));
  const to = normalizeReportDate(document.getElementById('to-filter'));
  if (from === null || to === null) return null;
  return {
    lecturerId: document.getElementById('lecturer-filter').value,
    courseId: document.getElementById('course-filter').value,
    from,
    to,
    academicYear: document.getElementById('year-filter').value.trim(),
    semester: document.getElementById('semester-filter').value.trim()
  };
}

function normalizeReportDate(input) {
  const value = input.value.trim();
  if (!value) {
    input.setCustomValidity('');
    return '';
  }
  const date = App.parseDateInput(value);
  input.setCustomValidity(date ? '' : 'Nhập một ngày hợp lệ theo định dạng dd/mm/yyyy.');
  return date;
}

async function exportCsv() {
  const values = reportFilterValues();
  if (!values) {
    document.getElementById('report-filter').reportValidity();
    return;
  }
  const button = document.getElementById('export-csv');
  App.setBusy(button, true, 'Đang tạo CSV…');
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => { if (value) params.set(key, value); });
  try {
    const response = await fetch(`/api/reports/export.csv?${params.toString()}`, { credentials: 'same-origin' });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || `Không thể tải báo cáo (${response.status}).`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'teaching-quality-report.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    App.showAlert(error.message);
  } finally {
    App.setBusy(button, false);
  }
}

function renderReports(reports) {
  reportCharts.splice(0).forEach((chart) => chart.destroy());
  const list = document.getElementById('report-list');
  const summary = document.getElementById('report-summary');
  list.replaceChildren();
  summary.textContent = `${reports.length} kết quả khảo sát theo chuyên ngành. Nội dung hiển thị tùy theo quyền tài khoản.`;
  if (!reports.length) {
    const empty = document.createElement('article');
    empty.className = 'panel text-secondary';
    empty.textContent = 'Không có báo cáo phù hợp với bộ lọc.';
    list.append(empty);
    return;
  }
  reports.forEach((report, index) => {
    const panel = document.createElement('article');
    panel.className = 'panel report-card';
    const title = document.createElement('h2');
    title.className = 'h5';
    title.textContent = report.title;
    const details = document.createElement('p');
    details.className = 'text-secondary';
    details.textContent = `${report.courseCode} · ${report.course} · ${report.class} · ${report.lecturer} · Khoa giảng viên: ${report.department} · Chuyên ngành sinh viên: ${report.studentDepartment} · ${report.academicYear} · ${report.semester} · ${formatDate(report.date)}`;
    const count = document.createElement('p');
    count.className = 'small fw-semibold';
    count.textContent = report.suppressed ? 'Số lượng phản hồi chưa đạt ngưỡng hiển thị.' : `${report.responses} phản hồi`;
    panel.append(title, details, count);
    if (report.suppressed) {
      const muted = document.createElement('p');
      muted.className = 'alert alert-secondary mb-0';
      muted.textContent = 'Kết quả được ẩn vì số lượng phản hồi chưa đạt ngưỡng bảo vệ quyền riêng tư.';
      panel.append(muted);
    } else if (report.questions.length) {
      const writtenResponses = report.questions.filter((question) => question.responses.length);
      if (writtenResponses.length) {
        const responseSection = document.createElement('section');
        responseSection.className = 'mb-4';
        const heading = document.createElement('h3');
        heading.className = 'h6';
        heading.textContent = 'Đánh giá bằng văn bản';
        responseSection.append(heading);
        writtenResponses.forEach((question) => {
          const questionHeading = document.createElement('p');
          questionHeading.className = 'fw-semibold mb-1';
          questionHeading.textContent = question.text;
          const listOfResponses = document.createElement('ul');
          listOfResponses.className = 'list-group list-group-flush mb-3';
          question.responses.forEach((response) => {
            const item = document.createElement('li');
            item.className = 'list-group-item px-0';
            item.textContent = response;
            listOfResponses.append(item);
          });
          responseSection.append(questionHeading, listOfResponses);
        });
        panel.append(responseSection);
      }
      const ratedQuestions = report.questions.filter((question) => question.average !== null);
      if (ratedQuestions.length) {
        const ratingDistribution = ratedQuestions.reduce((totals, question) =>
          totals.map((count, index) => count + question.distribution[index]), [0, 0, 0, 0, 0]);
        const chartWrap = document.createElement('div');
        chartWrap.className = 'chart-container';
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-label', `Điểm trung bình theo câu hỏi: ${report.title}`);
        chartWrap.append(canvas);
        const doughnutWrap = document.createElement('div');
        doughnutWrap.className = 'chart-container mt-4';
        const doughnut = document.createElement('canvas');
        doughnut.setAttribute('aria-label', `Phân bố điểm khảo sát: ${report.title}`);
        doughnutWrap.append(doughnut);
        const radarWrap = document.createElement('div');
        radarWrap.className = 'chart-container mt-4';
        const radar = document.createElement('canvas');
        radar.setAttribute('aria-label', `Hồ sơ điểm theo câu hỏi: ${report.title}`);
        radarWrap.append(radar);
        panel.append(chartWrap, radarWrap, doughnutWrap);
        reportCharts.push(new Chart(canvas, {
          type: 'bar',
          data: {
            labels: ratedQuestions.map((question) => question.text),
            datasets: [{ label: 'Điểm trung bình (1–5)', data: ratedQuestions.map((question) => question.average), backgroundColor: '#3c8bc4', borderRadius: 5 }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            indexAxis: 'y',
            scales: { x: { min: 0, max: 5, ticks: { stepSize: 1 } } },
            plugins: { tooltip: { callbacks: { afterLabel: (context) => `Phân bố điểm 1–5: ${ratedQuestions[context.dataIndex].distribution.join(' · ')}` } } }
          }
        }));
        reportCharts.push(new Chart(doughnut, {
          type: 'doughnut',
          data: {
            labels: ['1', '2', '3', '4', '5'],
            datasets: [{
              label: 'Lượt chọn',
              data: ratingDistribution,
              backgroundColor: ['#c94b4b', '#e08b55', '#e5c45d', '#6da9a2', '#3c8bc4']
            }]
          },
          options: { responsive: true, maintainAspectRatio: false }
        }));
        reportCharts.push(new Chart(radar, {
          type: 'radar',
          data: {
            labels: ratedQuestions.map((question) => question.text),
            datasets: [{
              label: `Điểm trung bình · ${report.lecturer}`,
              data: ratedQuestions.map((question) => question.average),
              backgroundColor: 'rgb(60 139 196 / 20%)',
              borderColor: '#3c8bc4',
              pointBackgroundColor: '#1769aa'
            }]
          },
          options: { responsive: true, maintainAspectRatio: false, scales: { r: { min: 0, max: 5, ticks: { stepSize: 1 } } } }
        }));
      }
    }
    list.append(panel);
  });
}

function renderCourseAverages(rows) {
  const summary = document.getElementById('course-average-summary');
  const chartWrap = document.getElementById('course-average-chart-wrap');
  const body = document.getElementById('course-average-body');
  const ratedRows = rows.filter((row) => row.average !== null);
  summary.textContent = 'Mỗi lượt đánh giá được tính trung bình từ các câu hỏi thang điểm 1–5, sau đó tổng hợp riêng theo học phần, giảng viên và chuyên ngành. Câu trả lời bằng văn bản không tính điểm.';
  chartWrap.replaceChildren();
  body.replaceChildren();

  if (ratedRows.length) {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', 'Điểm trung bình theo học phần và chuyên ngành sinh viên');
    chartWrap.append(canvas);
    reportCharts.push(new Chart(canvas, {
      type: 'bar',
      data: {
        labels: ratedRows.map((row) => `${row.courseCode} · ${row.lecturer} · ${row.studentDepartment}`),
        datasets: [{
          label: 'Điểm trung bình (1–5)',
          data: ratedRows.map((row) => row.average),
          backgroundColor: '#3c8bc4',
          borderRadius: 5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { min: 0, max: 5, ticks: { stepSize: 1 } } },
        plugins: { legend: { display: false } }
      }
    }));
  } else {
    const empty = document.createElement('p');
    empty.className = 'text-secondary text-center py-4 mb-0';
    empty.textContent = rows.length
      ? 'Có phản hồi nhưng chưa có câu trả lời thang điểm 1–5 để tính trung bình.'
      : 'Chưa có dữ liệu đánh giá phù hợp.';
    chartWrap.append(empty);
  }

  rows.forEach((row) => {
    const tr = document.createElement('tr');
    const values = [
      `${row.courseCode} · ${row.course}`,
      row.lecturer,
      row.studentDepartment,
      row.responses,
      row.average === null ? '—' : Number(row.average).toFixed(2)
    ];
    values.forEach((value) => {
      const cell = document.createElement('td');
      cell.textContent = value;
      tr.append(cell);
    });
    const responsesCell = document.createElement('td');
    if (row.anonymousResponses.length) {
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
    body.append(tr);
  });
  if (!rows.length) {
    const tr = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 6;
    cell.className = 'text-secondary text-center';
    cell.textContent = 'Chưa có dữ liệu đánh giá phù hợp.';
    tr.append(cell);
    body.append(tr);
  }
}

function formatDate(value) {
  return App.formatDate(value) || value;
}
