let currentRole = null;
let availableSurveys = [];
let studentCoursesById = new Map();
let studentMajorId = '';
let initialMajorFilterApplied = false;

document.addEventListener('DOMContentLoaded', async () => {
  try {
    const user = await App.currentUser();
    if (!user) return;
    currentRole = user.role;
    document.getElementById('catalog-search').addEventListener('submit', (event) => {
      event.preventDefault();
      loadCatalog();
    });
    if (currentRole === 'student') {
      const refreshWhenVisible = () => {
        if (!document.hidden) loadCatalog();
      };
      window.addEventListener('focus', refreshWhenVisible);
      document.addEventListener('visibilitychange', refreshWhenVisible);
      window.setInterval(refreshWhenVisible, 10000);
    }
    await loadCatalog();
  } catch (error) {
    App.showAlert(error.message);
  }
});

async function loadCatalog() {
  const button = document.querySelector('#catalog-search button[type="submit"]');
  App.setBusy(button, true, 'Đang tìm…');
  try {
    if (currentRole === 'student') {
      const studentCatalog = await App.api('/api/student/catalog');
      availableSurveys = studentCatalog.surveys;
      studentCoursesById = new Map(studentCatalog.courses.map((course) => [course.id, course]));
      studentMajorId = studentCatalog.major?.id || '';
    }
    const params = new URLSearchParams();
    const query = document.getElementById('catalog-query').value.trim();
    const majorId = document.getElementById('catalog-major').value ||
      (!initialMajorFilterApplied ? studentMajorId : '');
    if (query) params.set('q', query);
    if (majorId) params.set('majorId', majorId);
    const result = await App.api(`/api/catalog?${params.toString()}`);
    renderMajorFilter(result.majors, majorId);
    initialMajorFilterApplied = true;
    renderMajors(result.majors);
    renderCourses(result.courses);
  } catch (error) {
    App.showAlert(error.message);
  } finally {
    App.setBusy(button, false);
  }
}

function renderMajorFilter(majors, preferred = '') {
  const select = document.getElementById('catalog-major');
  const selected = select.value || preferred;
  select.replaceChildren(new Option('Tất cả chuyên ngành', ''));
  majors.forEach((major) => {
    select.add(new Option(`${major.code ? `${major.code} · ` : ''}${major.title}`, major.id));
  });
  if (majors.some((major) => major.id === selected)) select.value = selected;
}

function renderMajors(majors) {
  const list = document.getElementById('catalog-majors');
  list.replaceChildren();
  if (!majors.length) {
    list.textContent = 'Chưa có chuyên ngành trong danh mục.';
    return;
  }
  majors.forEach((major) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'list-group-item list-group-item-action';
    button.textContent = `${major.code ? `${major.code} · ` : ''}${major.title}${major.faculty ? ` · ${major.faculty}` : ''}`;
    button.addEventListener('click', () => {
      document.getElementById('catalog-major').value = major.id;
      loadCatalog();
    });
    list.append(button);
  });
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

function renderCourses(courses) {
  const list = document.getElementById('catalog-courses');
  list.replaceChildren();
  if (!courses.length) {
    const empty = document.createElement('p');
    empty.className = 'text-secondary';
    empty.textContent = 'Không tìm thấy học phần phù hợp.';
    list.append(empty);
    return;
  }
  courses.forEach((course) => {
    const column = document.createElement('div');
    column.className = 'col-md-6';
    const card = document.createElement('article');
    card.className = 'panel h-100';
    const title = document.createElement('h3');
    title.className = 'h5';
    title.textContent = `${course.code} · ${course.title}`;
    const majors = document.createElement('p');
    majors.className = 'small text-secondary';
    majors.textContent = course.majors.length
      ? course.majors.map((major) => `${major.code ? `${major.code} · ` : ''}${major.title}`).join(' / ')
      : 'Chưa gắn chuyên ngành';
    card.append(title, majors);
    if (currentRole === 'student') {
      const matchingSurveys = availableSurveys.filter((survey) => survey.course_id === course.id);
      const studentCourse = studentCoursesById.get(course.id);
      if (matchingSurveys.length) {
        matchingSurveys.forEach((survey) => {
          const row = document.createElement('div');
          row.className = 'border-top mt-3 pt-3';
          const surveyTitle = document.createElement('p');
          surveyTitle.className = 'fw-semibold mb-1';
          surveyTitle.textContent = `${survey.title} · ${survey.lecturer_name} · ${survey.class_name}`;
          const status = document.createElement('p');
          status.className = 'small mb-2';
          status.textContent = survey.is_open ? 'Trạng thái: Đang mở' : 'Trạng thái: Không mở';
          status.classList.add(survey.is_open ? 'text-success' : 'text-secondary');
          const link = document.createElement('a');
          link.className = survey.can_submit ? 'btn btn-primary btn-sm' : 'btn btn-outline-secondary btn-sm';
          link.href = `/main/evaluate.html?id=${encodeURIComponent(survey.id)}`;
          link.textContent = survey.review_available
            ? 'Xem lại khảo sát'
            : survey.can_submit ? 'Đánh giá' : 'Xem khảo sát';
          row.append(surveyTitle, status, link);
          card.append(row);
        });
      } else {
        const note = document.createElement('p');
        note.className = 'small text-secondary mb-0';
        note.textContent = 'Chưa có đợt khảo sát · Trạng thái: Không mở.';
        card.append(note);
        appendCourseQuestionPreview(card, studentCourse?.preview_questions || []);
      }
    }
    column.append(card);
    list.append(column);
  });
}
