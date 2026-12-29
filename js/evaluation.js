document.addEventListener('DOMContentLoaded', async () => {
  try {
    const user = await App.currentUser();
    if (!user) return;
    if (user.role !== 'student') {
      window.location.href = '/';
      return;
    }
    const surveyId = new URLSearchParams(window.location.search).get('id');
    if (!surveyId || !/^[a-f\d]{24}$/i.test(surveyId)) throw new Error('Liên kết khảo sát không hợp lệ.');
    const { survey, questions } = await App.api(`/api/surveys/${encodeURIComponent(surveyId)}`);
    document.getElementById('survey-title').textContent = survey.title;
    document.getElementById('survey-description').textContent = `${survey.course_title} · ${survey.lecturer_name}. ${survey.description || ''}`;
    const canSubmit = survey.can_submit === true;
    const status = document.getElementById('survey-status');
    status.className = `small fw-semibold ${canSubmit ? 'text-success' : 'text-secondary'}`;
    status.textContent = canSubmit
      ? 'Đang mở · Bạn có thể gửi đánh giá.'
      : survey.review_available
        ? 'Khảo sát đã kết thúc · Bạn có thể xem lại câu trả lời và kết quả tổng hợp.'
      : survey.is_open
        ? 'Đang mở nhưng bạn đã dùng hết lượt gửi; chỉ có thể xem trước.'
        : 'Không mở · Chỉ xem trước, chưa thể gửi đánh giá.';
    document.querySelector('.likert-guide').classList.toggle('d-none', !canSubmit);
    const questionList = document.getElementById('question-list');
    if (survey.review_available && survey.review) renderSurveyReview(survey.review);
    let currentGroup = '';
    questions.forEach((question, index) => {
      const group = question.target_type || (question.additional ? 'lecturer' : 'shared');
      if (group !== currentGroup) {
        const groupHeading = document.createElement('h2');
        groupHeading.className = 'h5 mt-4';
        groupHeading.textContent = ({
          shared: 'Câu hỏi chung',
          core: 'Đánh giá học phần',
          course: 'Câu hỏi riêng về học phần',
          lecturer: 'Câu hỏi riêng về giảng viên'
        })[group] || 'Câu hỏi';
        questionList.append(groupHeading);
        currentGroup = group;
      }
      const article = document.createElement('fieldset');
      article.className = 'question-card';
      const legend = document.createElement('legend');
      legend.className = 'fs-6 fw-semibold mb-1';
      legend.textContent = `${index + 1}. ${question.text}${question.required ? ' *' : ''}`;
      if (!canSubmit) {
        article.append(legend);
        if (question.description) {
          const description = document.createElement('p');
          description.className = 'small text-secondary mb-0';
          description.textContent = question.description;
          article.append(description);
        }
        questionList.append(article);
        return;
      }
      if (question.question_type === 'text') {
        const label = document.createElement('label');
        label.className = 'form-label';
        label.htmlFor = `response-${question.id}`;
        label.textContent = 'Phản hồi';
        const response = document.createElement('textarea');
        response.id = `response-${question.id}`;
        response.name = `response-${question.id}`;
        response.className = 'form-control';
        response.rows = 4;
        response.maxLength = 10000;
        response.required = Boolean(question.required);
        response.placeholder = 'Nhập tối đa 200 từ; không ghi thông tin cá nhân.';
        response.setAttribute('aria-describedby', `word-count-${question.id}`);
        const wordCount = document.createElement('p');
        wordCount.id = `word-count-${question.id}`;
        wordCount.className = 'text-secondary small mt-1 mb-0';
        wordCount.textContent = '0/200 từ';
        const privacyNote = document.createElement('p');
        privacyNote.className = 'text-secondary small mb-0';
        privacyNote.textContent = 'Phản hồi bằng văn bản chỉ hiển thị trong báo cáo khi đạt ngưỡng bảo vệ quyền riêng tư.';
        response.addEventListener('input', () => {
          const words = response.value.trim().split(/\s+/).filter(Boolean).length;
          wordCount.textContent = `${words}/200 từ`;
          response.setCustomValidity(words > 200 ? 'Vui lòng giới hạn câu trả lời trong 200 từ.' : '');
        });
        article.append(legend, label, response, wordCount, privacyNote);
      } else {
        const modeLabel = document.createElement('p');
        modeLabel.className = 'form-label mb-2';
        modeLabel.textContent = 'Chọn một mức điểm:';
        const options = document.createElement('div');
        options.className = 'likert-options';
        for (let score = 1; score <= 5; score += 1) {
          const wrapper = document.createElement('div');
          wrapper.className = 'likert-choice';
          const input = document.createElement('input');
          input.type = 'radio';
          input.name = `question-${question.id}`;
          input.id = `question-${question.id}-${score}`;
          input.value = String(score);
          input.required = Boolean(question.required);
          const label = document.createElement('label');
          label.htmlFor = input.id;
          label.textContent = String(score);
          label.setAttribute('aria-label', `Điểm ${score}`);
          wrapper.append(input, label);
          options.append(wrapper);
        }
        article.append(legend, modeLabel, options);
      }
      questionList.append(article);
    });

    const form = document.getElementById('evaluation-form');
    if (!canSubmit) {
      document.getElementById('evaluation-feedback-field').classList.add('d-none');
      document.getElementById('evaluation-actions').classList.add('d-none');
      document.getElementById('preview-back').classList.remove('d-none');
      return;
    }
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const button = document.getElementById('submit-evaluation');
      App.setBusy(button, true, 'Đang gửi…');
      const answers = questions.flatMap((question) => {
        if (question.question_type === 'text') {
          const responseText = form.elements[`response-${question.id}`].value.trim();
          if (!responseText) return [];
          return [{ questionId: question.id, responseText }];
        }
        const score = form.elements[`question-${question.id}`].value;
        if (!score && !question.required) return [];
        return [{ questionId: question.id, score: Number(score) }];
      });
      try {
        const result = await App.api(`/api/surveys/${encodeURIComponent(surveyId)}/submit`, {
          method: 'POST',
          body: JSON.stringify({ answers, feedback: form.elements.feedback.value.trim() })
        });
        App.showAlert(
          `${result.message} Lượt đã gửi: ${result.attemptsUsed}/${result.maxSubmissions}; còn ${result.attemptsRemaining}.`,
          'success'
        );
        if (result.attemptsRemaining > 0) {
          App.setBusy(button, false);
          button.textContent = 'Gửi lại đánh giá';
        } else {
          form.replaceChildren();
          const back = document.createElement('a');
          back.className = 'btn btn-outline-primary';
          back.href = '/';
          back.textContent = 'Quay lại danh sách khảo sát';
          form.append(back);
        }
      } catch (error) {
        App.showAlert(error.message);
        App.setBusy(button, false);
      }
    });
  } catch (error) {
    App.showAlert(error.message);
    document.getElementById('submit-evaluation').disabled = true;
  }
});

function renderSurveyReview(review) {
  const section = document.getElementById('survey-review');
  const personal = document.getElementById('personal-review');
  const aggregate = document.getElementById('aggregate-review');
  section.classList.remove('d-none');

  const personalHeading = document.createElement('h3');
  personalHeading.className = 'h6';
  personalHeading.textContent = 'Câu trả lời của bạn';
  personal.append(personalHeading);
  if (review.personalResponse) {
    const responseList = document.createElement('div');
    responseList.className = 'd-grid gap-2';
    for (const answer of review.personalResponse.answers || []) {
      const item = document.createElement('article');
      item.className = 'border rounded p-3';
      const question = document.createElement('p');
      question.className = 'fw-semibold mb-1';
      question.textContent = answer.text;
      const response = document.createElement('p');
      response.className = 'mb-0';
      response.textContent = answer.score !== undefined
        ? `Mức đánh giá: ${answer.score}/5`
        : answer.response_text || '';
      item.append(question, response);
      responseList.append(item);
    }
    personal.append(responseList);
    if (review.personalResponse.feedback) {
      const feedback = document.createElement('p');
      feedback.className = 'small text-secondary mt-2 mb-0';
      feedback.textContent = `Ý kiến bổ sung của bạn: ${review.personalResponse.feedback}`;
      personal.append(feedback);
    }
  } else {
    const note = document.createElement('p');
    note.className = 'small text-secondary';
    note.textContent = review.personalResponseUnavailable
      ? 'Lượt gửi này được lưu trước khi có chức năng lưu câu trả lời cá nhân nên không thể khôi phục câu trả lời.'
      : 'Bạn chưa gửi câu trả lời cho khảo sát này.';
    personal.append(note);
  }

  const aggregateHeading = document.createElement('h3');
  aggregateHeading.className = 'h6';
  aggregateHeading.textContent = 'Kết quả tổng hợp';
  aggregate.append(aggregateHeading);
  if (review.results.suppressed) {
    const note = document.createElement('p');
    note.className = 'small text-secondary';
    note.textContent = `Kết quả sẽ hiển thị khi đạt ít nhất ${review.results.minimumResponses} lượt phản hồi.`;
    aggregate.append(note);
    return;
  }
  const summary = document.createElement('p');
  summary.className = 'small text-secondary';
  summary.textContent = `${review.results.responses} lượt phản hồi. Ý kiến văn bản không hiển thị trong phần tổng hợp này.`;
  aggregate.append(summary);
  for (const result of review.results.questions) {
    const item = document.createElement('article');
    item.className = 'border rounded p-3 mb-2';
    const question = document.createElement('p');
    question.className = 'fw-semibold mb-1';
    question.textContent = result.text;
    const scores = document.createElement('p');
    scores.className = 'small text-secondary mb-0';
    scores.textContent = `Trung bình ${result.average}/5 · ${result.answerCount} lượt chấm · Phân bố 1–5: ${result.distribution.join(' / ')}`;
    item.append(question, scores);
    aggregate.append(item);
  }
  if (!review.results.questions.length) {
    const note = document.createElement('p');
    note.className = 'small text-secondary';
    note.textContent = 'Khảo sát không có câu hỏi thang điểm để tổng hợp.';
    aggregate.append(note);
  }
}
