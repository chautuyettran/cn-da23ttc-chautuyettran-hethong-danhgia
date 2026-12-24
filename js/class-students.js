document.addEventListener('DOMContentLoaded', async () => {
  const list = document.getElementById('student-list');
  const status = document.getElementById('list-status');
  const description = document.getElementById('class-description');
  const classId = new URLSearchParams(window.location.search).get('classId');

  try {
    const user = await App.currentUser();
    if (!user) return;
    if (user.role !== 'admin') {
      window.location.replace('/');
      return;
    }
    if (!classId) throw new Error('Không tìm thấy mã lớp trong liên kết.');

    const result = await App.api(`/api/admin/classes/${encodeURIComponent(classId)}/students`);
    description.textContent = `${result.class.code} — ${result.class.name}`;
    status.textContent = `${result.students.length} sinh viên`;
    list.replaceChildren();
    if (!result.students.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 3;
      cell.className = 'text-secondary py-4';
      cell.textContent = 'Chưa có sinh viên trong lớp.';
      row.append(cell);
      list.append(row);
      return;
    }

    result.students.forEach((student) => {
      const row = document.createElement('tr');
      [student.student_id, student.full_name, student.email].forEach((value) => {
        const cell = document.createElement('td');
        cell.textContent = value || '—';
        row.append(cell);
      });
      list.append(row);
    });
  } catch (error) {
    list.replaceChildren();
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 3;
    cell.className = 'text-danger py-4';
    cell.textContent = error.message || 'Không thể tải danh sách sinh viên.';
    row.append(cell);
    list.append(row);
    status.textContent = '';
    App.showAlert(error.message || 'Không thể tải danh sách sinh viên.');
  }
});
