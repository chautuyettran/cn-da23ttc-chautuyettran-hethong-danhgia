const TVU_MAJOR_SOURCE_URL = 'https://tuyensinh.tvu.edu.vn/wp-json/wp/v2/pages/2012';

function decodeHtml(value) {
  const namedEntities = {
    amp: '&',
    apos: "'",
    nbsp: ' ',
    ndash: '–',
    mdash: '—',
    quot: '"',
    rsquo: '’',
    lsquo: '‘'
  };
  return value
    .replace(/&#x([a-f\d]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&([a-z]+);/gi, (entity, name) => namedEntities[name.toLowerCase()] || entity);
}

function htmlText(value) {
  return decodeHtml(value.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizedTitle(title) {
  return title.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseTvuUndergraduateMajors(renderedHtml) {
  if (typeof renderedHtml !== 'string') {
    throw new TypeError('Nội dung danh mục ngành TVU không hợp lệ.');
  }

  const majors = [];
  const seenCodes = new Set();
  const seenCodedTitles = new Set();
  const seenUncodedTitles = new Set();
  const skipped = { duplicate: 0 };
  const groupRegex = /<label\b[^>]*>([\s\S]*?)<\/label>\s*<ul\b[^>]*class=["'][^"']*\bgroup-list\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi;
  let group;

  while ((group = groupRegex.exec(renderedHtml))) {
    const faculty = htmlText(group[1]);
    if (/^(?:DỰ BỊ ĐẠI HỌC|TUYỂN SINH)/i.test(faculty)) break;

    const itemRegex = /<li\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>\s*<\/li>/gi;
    let item;
    while ((item = itemRegex.exec(group[2]))) {
      let title = htmlText(item[2]);
      const isPending = /đang cập nhật/i.test(title);
      title = title
        .replace(/\s*\(đang cập nhật\)\s*/ig, ' ')
        .replace(/\s*[–-]\s*(?:đạt kiểm định|kiểm định)[\s\S]*$/i, '')
        .replace(/\s+ngành mới$/i, '')
        .trim();
      const href = item[1].match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2] || '';
      const code = href.match(/(\d{7})(?:\D|$)/)?.[1] || null;
      const normalized = normalizedTitle(title);
      if (!title || (code && seenCodes.has(code)) ||
          (!code && (seenCodedTitles.has(normalized) || seenUncodedTitles.has(normalized)))) {
        skipped.duplicate += 1;
        continue;
      }

      if (code) {
        seenCodes.add(code);
        seenCodedTitles.add(normalized);
      } else {
        seenUncodedTitles.add(normalized);
      }
      majors.push({ code, title, faculty, is_active: !isPending });
    }
  }

  return { majors, skipped };
}

async function fetchTvuUndergraduateMajors() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response;
  let page;
  try {
    response = await fetch(TVU_MAJOR_SOURCE_URL, {
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!response.ok) {
      throw Object.assign(new Error('TVU hiện không cung cấp được danh mục ngành.'), {
        status: 502
      });
    }
    page = await response.json();
  } catch {
    if (response?.ok === false) {
      throw Object.assign(new Error('TVU hiện không cung cấp được danh mục ngành.'), {
        status: 502
      });
    }
    throw Object.assign(new Error('Không thể tải dữ liệu danh mục tuyển sinh công khai của TVU.'), {
      status: 502
    });
  } finally {
    clearTimeout(timeout);
  }

  const result = parseTvuUndergraduateMajors(page?.content?.rendered);
  if (!result.majors.length) {
    throw Object.assign(new Error('Không tìm thấy ngành đại học có mã ngành trong danh mục TVU.'), {
      status: 502
    });
  }

  return { ...result, modified: page.modified || '' };
}

module.exports = {
  TVU_MAJOR_SOURCE_URL,
  parseTvuUndergraduateMajors,
  fetchTvuUndergraduateMajors
};
