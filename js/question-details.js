document.addEventListener('DOMContentLoaded', async () => {
  const params = new URLSearchParams(window.location.search);
  const type = params.get('type');
  const id = params.get('id');
  const isCourse = type === 'course';
  const resource = isCourse ? 'courses' : 'question-sets';
  document.getElementById('back-to-list').href = `/main/admin.html?resource=${resource}`;

  try {
    const user = await App.currentUser();
    if (!user) return;
    if (user.role !== 'admin') {
      window.location.href = '/';
      return;
    }
    if (!id || !['course', 'question-set'].includes(type)) {
      throw new Error('Liên kết chi tiết không hợp lệ.');
    }

    const endpoint = isCourse
      ? `/api/admin/courses/${encodeURIComponent(id)}/details`
      : `/api/admin/question-sets/${encodeURIComponent(id)}`;
    const result = await App.api(endpoint);
    const title = document.getElementById('detail-title');
    const subtitle = document.getElementById('detail-subtitle');
    let questions;

    if (isCourse) {
      title.textContent = `${result.course.code} — ${result.course.title}`;
      subtitle.textContent = result.course.question_set_title
        ? `Bộ câu hỏi đang dùng: ${result.course.question_set_title}`
        : 'Học phần chưa được gắn bộ câu hỏi.';
      questions = result.questions;
    } else {
      title.textContent = result.questionSet.title;
      subtitle.textContent = result.questionSet.description || '';
      questions = result.questions;
    }

    renderQuestions(questions);
  } catch (error) {
    App.showAlert(error.message);
    document.getElementById('detail-title').textContent = 'Không thể tải chi tiết';
  }
});

function renderQuestions(questions) {
  const host = document.getElementById('question-groups');
  const groupLabels = {
    core: 'Câu hỏi đánh giá chung',
    course: 'Câu hỏi riêng về học phần',
    lecturer: 'Câu hỏi riêng về giảng viên'
  };
  const groups = new Map();
  questions.forEach((question) => {
    const targetType = question.target_type || 'core';
    if (!groups.has(targetType)) groups.set(targetType, []);
    groups.get(targetType).push(question);
  });

  if (!questions.length) {
    const empty = document.createElement('p');
    empty.className = 'text-secondary mb-0';
    empty.textContent = 'Chưa có câu hỏi trong nội dung này.';
    host.append(empty);
    return;
  }

  groups.forEach((items, targetType) => {
    const section = document.createElement('section');
    section.className = 'mb-4';
    const heading = document.createElement('h3');
    heading.className = 'h6 fw-bold';
    heading.textContent = groupLabels[targetType] || 'Câu hỏi khác';
    const list = document.createElement('ol');
    list.className = 'mb-0';

    items.forEach((question) => {
      const item = document.createElement('li');
      item.className = 'mb-3';
      const text = document.createElement('p');
      text.className = 'mb-1';
      text.textContent = `${question.text}${question.is_required ? ' *' : ''}`;
      const metadata = document.createElement('small');
      metadata.className = 'text-secondary';
      metadata.textContent = [
        question.category,
        question.question_type === 'text' ? 'Trả lời dạng văn bản' : 'Thang điểm 1–5'
      ].filter(Boolean).join(' · ');
      item.append(text, metadata);
      list.append(item);
    });

    section.append(heading, list);
    host.append(section);
  });
}
