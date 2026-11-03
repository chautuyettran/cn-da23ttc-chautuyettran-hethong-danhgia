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
    const questionList = document.getElementById('question-list');
    questions.forEach((question, index) => {
      const article = document.createElement('fieldset');
      article.className = 'question-card';
      const legend = document.createElement('legend');
      legend.className = 'fs-6 fw-semibold mb-1';
      legend.textContent = `${index + 1}. ${question.text}`;
      if (question.question_type === 'text') {
        const label = document.createElement('label');
        label.className = 'form-label';
        label.htmlFor = `response-${question.id}`;
        label.textContent = 'Câu trả lời (không bắt buộc, tối đa 200 từ)';
        const response = document.createElement('textarea');
        response.id = `response-${question.id}`;
        response.name = `response-${question.id}`;
        response.className = 'form-control';
        response.rows = 4;
        response.maxLength = 10000;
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
        modeLabel.textContent = 'Chọn một mức điểm (bắt buộc):';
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
          input.required = true;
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
        return [{
          questionId: question.id,
          score: Number(form.elements[`question-${question.id}`].value)
        }];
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
