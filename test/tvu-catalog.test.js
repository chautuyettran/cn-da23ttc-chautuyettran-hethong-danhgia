const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTvuUndergraduateMajors } = require('../backend/services/tvu-catalog');

test('TVU parser imports coded, uncoded, and pending undergraduate majors', () => {
  const html = `
    <label>NÔNG NGHIỆP - THỦY SẢN</label>
    <ul class="group-list">
      <li><a href="http://localhost/path/nganh-nong-nghiep-7620101-dat-kiem-dinh/"><strong>Nông nghiệp</strong></a></li>
      <li><a href="/path/cong-nghe-moi">Công nghệ mới</a></li>
      <li><a href="/path/nganh-dang-cap-nhat">Chương trình mới (Đang cập nhật)</a></li>
    </ul>
    <label>DỰ BỊ ĐẠI HỌC</label>
    <ul class="group-list"><li><a href="/path/7620999">Không nhập</a></li></ul>
    <label>TUYỂN SINH THẠC SĨ</label>
    <ul class="group-list"><li><a href="/path/7620888">Không nhập</a></li></ul>`;

  const result = parseTvuUndergraduateMajors(html);
  assert.deepEqual(result.majors, [
    {
      code: '7620101',
      title: 'Nông nghiệp',
      faculty: 'NÔNG NGHIỆP - THỦY SẢN',
      is_active: true
    },
    {
      code: null,
      title: 'Công nghệ mới',
      faculty: 'NÔNG NGHIỆP - THỦY SẢN',
      is_active: true
    },
    {
      code: null,
      title: 'Chương trình mới',
      faculty: 'NÔNG NGHIỆP - THỦY SẢN',
      is_active: false
    }
  ]);
  assert.deepEqual(result.skipped, { duplicate: 0 });
});

test('TVU parser rejects a missing rendered page body', () => {
  assert.throws(() => parseTvuUndergraduateMajors(null), /không hợp lệ/);
});
