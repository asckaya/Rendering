/* Eastern web component library — lightweight interaction layer.
   Static demo only: no network calls, no order creation, no invented success. */
(() => {
  if (new URLSearchParams(window.location.search).has('embed')) {
    document.body.classList.add('ui-demo--embed');
  }
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const pad = (value) => String(value).padStart(2, '0');
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const REAL_TODAY = startOfDay(new Date());
  const DEMO_FLOOR = parseISO('2026-12-01');

  function parseISO(value) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day);
  }

  function startOfDay(value) {
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }

  function addDays(value, amount) {
    const next = new Date(value);
    next.setDate(next.getDate() + amount);
    return startOfDay(next);
  }

  function addMonths(value, amount) {
    return new Date(value.getFullYear(), value.getMonth() + amount, 1);
  }

  function startOfMonth(value) {
    return new Date(value.getFullYear(), value.getMonth(), 1);
  }

  function sameDay(a, b) {
    return Boolean(
      a &&
        b &&
        a.getFullYear() === b.getFullYear() &&
        a.getMonth() === b.getMonth() &&
        a.getDate() === b.getDate(),
    );
  }

  function iso(value) {
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }

  function formatCN(value) {
    return `${value.getMonth() + 1}月${value.getDate()}日`;
  }

  function daysBetween(start, end) {
    return Math.round((startOfDay(end) - startOfDay(start)) / 86400000) + 1;
  }

  const MIN_DATE = REAL_TODAY > parseISO('2026-12-31') ? DEMO_FLOOR : REAL_TODAY;
  const MAX_DATE = parseISO('2027-12-31');

  function priceFor(date, offset = 0) {
    const weekday = date.getDay();
    const weekend = weekday === 0 || weekday === 6 ? 90 : 0;
    const raw =
      390 + ((date.getDate() * 37 + (date.getMonth() + 1) * 53 + offset * 71) % 330) + weekend;
    return Math.round(raw / 10) * 10;
  }

  let toastTimer = 0;
  function toast(message) {
    const element = $('#toast');
    if (!element) return;
    element.textContent = message;
    element.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => element.classList.remove('is-visible'), 2800);
  }

  /* Tabs: focusgroup + explicit roving tabindex so the pattern also works
     where the focusgroup attribute is not implemented yet. */
  function setupTabs(root) {
    const tablist = $('[role="tablist"]', root);
    if (!tablist) return;
    const tabs = $$('[role="tab"]', tablist);
    const panels = tabs.map((tab) => document.getElementById(tab.getAttribute('aria-controls')));

    function activate(tab, moveFocus = false) {
      tabs.forEach((item) => {
        const selected = item === tab;
        item.setAttribute('aria-selected', String(selected));
        item.tabIndex = selected ? 0 : -1;
      });
      panels.forEach((panel) => {
        if (!panel) return;
        if (panel.id === tab.getAttribute('aria-controls')) panel.removeAttribute('hidden');
        else panel.setAttribute('hidden', 'until-found');
      });
      if (moveFocus) tab.focus();
    }

    tablist.addEventListener('click', (event) => {
      const tab = event.target.closest('[role="tab"]');
      if (tab) activate(tab);
    });

    tablist.addEventListener('keydown', (event) => {
      const index = tabs.indexOf(document.activeElement);
      if (index < 0) return;
      let next = null;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      if (next === null) return;
      event.preventDefault();
      activate(tabs[next], true);
    });

    root.addEventListener(
      'beforematch',
      (event) => {
        const panel = event.target.closest('[role="tabpanel"]');
        if (!panel) return;
        const tab = tabs.find((item) => item.getAttribute('aria-controls') === panel.id);
        if (tab) activate(tab);
      },
      true,
    );

    activate(tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') || tabs[0]);
  }

  /* Generic dialog helpers. Native <dialog> owns the focus trap and Escape. */
  function openDialog(dialog) {
    if (!dialog || dialog.open) return;
    dialog._opener = document.activeElement;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  function setupDialogs() {
    $$('dialog').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom;
        if (!inside) closeDialog(dialog);
      });
      dialog.addEventListener('close', () => {
        if (dialog._opener instanceof HTMLElement) dialog._opener.focus();
      });
      $$('[data-close-dialog]', dialog).forEach((button) => {
        button.addEventListener('click', () => closeDialog(dialog));
      });
    });
  }

  /* Search panel */
  const searchState = {
    origin: { name: '上海', code: 'SHA' },
    destination: { name: '北京', code: 'PEK' },
    date: parseISO('2026-12-04'),
    end: null,
    trip: 'oneway',
  };

  function paintCityField(target, city) {
    const value = $(`[data-field-value="${target}"]`);
    if (!value) return;
    const small = document.createElement('small');
    small.textContent = city.code;
    value.replaceChildren(document.createTextNode(`${city.name} `), small);
  }

  function paintDateField() {
    const value = $('[data-date-value]');
    const hint = $('[data-date-hint]');
    if (!value) return;
    const weekday = document.createElement('small');
    weekday.textContent = WEEKDAYS[searchState.date.getDay()];
    value.replaceChildren(
      document.createTextNode(formatCN(searchState.date)),
      document.createTextNode(' '),
      weekday,
    );
    if (hint) {
      if (searchState.trip === 'round')
        hint.textContent = searchState.end
          ? `往返 · ${daysBetween(searchState.date, searchState.end)} 天`
          : '往返 · 待选返程';
      else if (searchState.trip === 'multi') hint.textContent = '多段';
      else hint.textContent = '单程';
    }
  }

  function setSearchNote(message, error = false) {
    const note = $('[data-search-note]');
    if (!note) return;
    note.textContent = message;
    note.classList.toggle('is-error', error);
  }

  function setupSearch() {
    const form = $('[data-search-form]');
    if (!form) return;

    paintCityField('origin', searchState.origin);
    paintCityField('destination', searchState.destination);
    paintDateField();

    $$('input[name="trip"]', form).forEach((radio) => {
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        searchState.trip = radio.value;
        if (radio.value === 'oneway') searchState.end = null;
        if (radio.value === 'round' && !searchState.end)
          searchState.end = addDays(searchState.date, 4);
        paintDateField();
        setSearchNote(
          radio.value === 'multi'
            ? '多段行程在演示中未开放，请先用单程或往返。'
            : '演示：条件在本页校验，不连接航班接口。',
          radio.value === 'multi',
        );
      });
    });

    $('[data-swap]')?.addEventListener('click', () => {
      [searchState.origin, searchState.destination] = [searchState.destination, searchState.origin];
      paintCityField('origin', searchState.origin);
      paintCityField('destination', searchState.destination);
      setSearchNote(
        `已交换：${searchState.origin.name} ${searchState.origin.code} → ${searchState.destination.name} ${searchState.destination.code}。`,
      );
    });

    $('[data-date-target]')?.addEventListener('click', () => {
      openDateDialog({
        start: searchState.date,
        end: searchState.end,
        oneWay: searchState.trip !== 'round',
        title: '选择出行日期',
        onApply: (start, end) => {
          searchState.date = start;
          searchState.end = end;
          paintDateField();
          setSearchNote(
            `已选择 ${formatCN(start)}${end ? ` 至 ${formatCN(end)}` : ''}；仍为演示条件，未查询真实航班。`,
          );
        },
      });
    });

    $('[data-points]')?.addEventListener('change', (event) => {
      setSearchNote(
        event.target.checked
          ? '已切换为积分兑换（演示）：不改变价格，也不校验积分余额。'
          : '已关闭积分兑换（演示）。',
      );
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (searchState.trip === 'multi') {
        setSearchNote('多段行程在演示中未开放，请选择单程或往返。', true);
        return;
      }
      if (searchState.origin.name === searchState.destination.name) {
        setSearchNote('出发地和目的地不能相同，请重新选择。', true);
        return;
      }
      if (!searchState.date) {
        setSearchNote('请选择出发日期。', true);
        return;
      }
      if (searchState.trip === 'round' && !searchState.end) {
        setSearchNote('往返行程需要选择返程日期。', true);
        return;
      }
      const points = $('[data-points]')?.checked ? ' · 积分兑换（演示）' : '';
      setSearchNote(
        `演示：${searchState.origin.name} ${searchState.origin.code} → ${searchState.destination.name} ${searchState.destination.code}，${formatCN(searchState.date)}${searchState.end ? ` – ${formatCN(searchState.end)}` : ''}${points}。未调用真实航班接口。`,
      );
    });
  }

  function setupDemoForms() {
    $$('[data-demo-form]').forEach((form) => {
      const note = form.parentElement.querySelector('[data-form-note]');
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!note) return;
        note.setAttribute('role', 'status');
        note.classList.remove('is-error');
        const empty = $$('input', form).some(
          (input) => input.type !== 'date' && !input.value.trim(),
        );
        if (empty) {
          note.textContent = '请填写查询条件后再查询。演示界面不会连接真实接口。';
          note.classList.add('is-error');
          return;
        }
        note.textContent = `演示：已接收${form.dataset.demoForm}查询条件，不连接真实接口。`;
      });
    });
  }

  /* City data: a compact demo set; names, airports and codes are illustrative. */
  const CITY_GROUPS = {
    domestic: {
      A: [
        ['鞍山', 'AOG'],
        ['安庆', 'AQG'],
        ['安顺', 'AVA'],
        ['阿里', 'NGQ'],
      ],
      B: [
        ['北京', 'PEK'],
        ['包头', 'BAV'],
        ['北海', 'BHY'],
        ['博乐', 'BPL'],
      ],
      C: [
        ['成都', 'CTU'],
        ['重庆', 'CKG'],
        ['长沙', 'CSX'],
        ['长春', 'CGQ'],
        ['常州', 'CZX'],
        ['潮汕', 'SWA'],
      ],
      D: [
        ['大连', 'DLC'],
        ['大理', 'DLU'],
        ['丹东', 'DDG'],
        ['大庆', 'DQA'],
        ['敦煌', 'DNH'],
      ],
      E: [
        ['鄂尔多斯', 'DSN'],
        ['恩施', 'ENH'],
      ],
      F: [
        ['福州', 'FOC'],
        ['阜阳', 'FUG'],
        ['抚远', 'FYJ'],
      ],
      G: [
        ['广州', 'CAN'],
        ['桂林', 'KWL'],
        ['贵阳', 'KWE'],
        ['赣州', 'KOW'],
        ['格尔木', 'GOQ'],
      ],
      H: [
        ['杭州', 'HGH'],
        ['哈尔滨', 'HRB'],
        ['合肥', 'HFE'],
        ['海口', 'HAK'],
        ['呼和浩特', 'HET'],
        ['惠州', 'HUZ'],
        ['黄山', 'TXN'],
        ['香港', 'HKG'],
      ],
      J: [
        ['济南', 'TNA'],
        ['揭阳', 'SWA'],
        ['佳木斯', 'JMU'],
        ['济宁', 'JNG'],
        ['九寨沟', 'JZH'],
      ],
      K: [
        ['昆明', 'KMG'],
        ['喀什', 'KHG'],
        ['克拉玛依', 'KRY'],
        ['库尔勒', 'KRL'],
      ],
      L: [
        ['拉萨', 'LXA'],
        ['兰州', 'LHW'],
        ['丽江', 'LJG'],
        ['连云港', 'LYG'],
        ['临沂', 'LYI'],
        ['柳州', 'LZH'],
        ['洛阳', 'LYA'],
      ],
      M: [
        ['澳门', 'MFM'],
        ['牡丹江', 'MDG'],
        ['满洲里', 'NZH'],
        ['绵阳', 'MIG'],
        ['梅州', 'MXZ'],
      ],
      N: [
        ['南京', 'NKG'],
        ['南宁', 'NNG'],
        ['宁波', 'NGB'],
        ['南昌', 'KHN'],
        ['南阳', 'NNY'],
        ['南通', 'NTG'],
      ],
      Q: [
        ['青岛', 'TAO'],
        ['泉州', 'JJN'],
        ['秦皇岛', 'BPE'],
        ['齐齐哈尔', 'NDG'],
        ['衢州', 'JUZ'],
      ],
      S: [
        ['上海', 'SHA'],
        ['三亚', 'SYX'],
        ['深圳', 'SZX'],
        ['沈阳', 'SHE'],
        ['石家庄', 'SJW'],
        ['汕头', 'SWA'],
      ],
      T: [
        ['天津', 'TSN'],
        ['太原', 'TYN'],
        ['台州', 'HYN'],
        ['通辽', 'TGO'],
        ['腾冲', 'TCZ'],
        ['台北', 'TPE'],
      ],
      W: [
        ['武汉', 'WUH'],
        ['无锡', 'WUX'],
        ['温州', 'WNZ'],
        ['乌鲁木齐', 'URC'],
        ['威海', 'WEH'],
        ['潍坊', 'WEF'],
        ['武夷山', 'WUS'],
        ['万州', 'WXN'],
      ],
      X: [
        ['西安', 'XIY'],
        ['厦门', 'XMN'],
        ['西宁', 'XNN'],
        ['徐州', 'XUZ'],
        ['襄阳', 'XFN'],
        ['西双版纳', 'JHG'],
        ['西昌', 'XIC'],
      ],
      Y: [
        ['烟台', 'YNT'],
        ['银川', 'INC'],
        ['宜昌', 'YIH'],
        ['扬州', 'YTY'],
        ['延吉', 'YNJ'],
        ['义乌', 'YIW'],
        ['宜宾', 'YBP'],
        ['玉树', 'YUS'],
      ],
      Z: [
        ['郑州', 'CGO'],
        ['珠海', 'ZUH'],
        ['湛江', 'ZHA'],
        ['张家界', 'DYG'],
        ['遵义', 'ZYI'],
        ['舟山', 'HSN'],
        ['昭通', 'ZAT'],
      ],
    },
    international: {
      A: [
        ['阿姆斯特丹', 'AMS'],
        ['奥克兰', 'AKL'],
        ['阿德莱德', 'ADL'],
        ['阿拉木图', 'ALA'],
      ],
      B: [
        ['巴黎', 'CDG'],
        ['布里斯班', 'BNE'],
        ['柏林', 'BER'],
        ['布鲁塞尔', 'BRU'],
        ['波士顿', 'BOS'],
      ],
      C: [
        ['芝加哥', 'ORD'],
        ['冲绳', 'OKA'],
        ['开罗', 'CAI'],
        ['哥本哈根', 'CPH'],
      ],
      D: [
        ['迪拜', 'DXB'],
        ['多伦多', 'YYZ'],
        ['达卡', 'DAC'],
        ['都柏林', 'DUB'],
        ['东京', 'NRT'],
        ['大阪', 'KIX'],
      ],
      F: [
        ['法兰克福', 'FRA'],
        ['福冈', 'FUK'],
        ['佛罗伦萨', 'FLR'],
      ],
      G: [['关岛', 'GUM']],
      H: [
        ['河内', 'HAN'],
        ['胡志明市', 'SGN'],
        ['黄金海岸', 'OOL'],
        ['赫尔辛基', 'HEL'],
      ],
      J: [
        ['吉隆坡', 'KUL'],
        ['旧金山', 'SFO'],
        ['金边', 'PNH'],
        ['济州', 'CJU'],
      ],
      K: [
        ['凯恩斯', 'CNS'],
        ['卡萨布兰卡', 'CMN'],
      ],
      L: [
        ['伦敦', 'LHR'],
        ['洛杉矶', 'LAX'],
        ['罗马', 'FCO'],
        ['里斯本', 'LIS'],
      ],
      M: [
        ['曼谷', 'BKK'],
        ['墨尔本', 'MEL'],
        ['马尼拉', 'MNL'],
        ['马德里', 'MAD'],
        ['米兰', 'MXP'],
        ['慕尼黑', 'MUC'],
        ['莫斯科', 'SVO'],
      ],
      N: [
        ['纽约', 'JFK'],
        ['内罗毕', 'NBO'],
      ],
      P: [
        ['珀斯', 'PER'],
        ['普吉', 'HKT'],
      ],
      S: [
        ['首尔', 'ICN'],
        ['新加坡', 'SIN'],
        ['悉尼', 'SYD'],
        ['圣保罗', 'GRU'],
      ],
      T: [['檀香山', 'HNL']],
      W: [
        ['温哥华', 'YVR'],
        ['华盛顿', 'IAD'],
      ],
      X: [
        ['西雅图', 'SEA'],
        ['新德里', 'DEL'],
      ],
      Y: [
        ['雅加达', 'CGK'],
        ['伊斯坦布尔', 'IST'],
        ['仰光', 'RGN'],
      ],
      Z: [['苏黎世', 'ZRH']],
    },
  };

  const HOT_CITIES = {
    domestic: [
      ['北京', 'PEK'],
      ['上海', 'SHA'],
      ['广州', 'CAN'],
      ['深圳', 'SZX'],
      ['成都', 'CTU'],
      ['杭州', 'HGH'],
      ['西安', 'XIY'],
      ['重庆', 'CKG'],
      ['昆明', 'KMG'],
      ['三亚', 'SYX'],
    ],
    international: [
      ['香港', 'HKG'],
      ['东京', 'NRT'],
      ['首尔', 'ICN'],
      ['新加坡', 'SIN'],
      ['曼谷', 'BKK'],
      ['悉尼', 'SYD'],
      ['伦敦', 'LHR'],
      ['巴黎', 'CDG'],
    ],
  };

  const SUGGESTION_AIRPORTS = [
    {
      type: '机场',
      name: '上海虹桥',
      sub: '虹桥机场',
      code: 'SHA',
      distance: '13.2 km',
      region: 'domestic',
    },
    {
      type: '机场',
      name: '上海浦东',
      sub: '浦东机场',
      code: 'PVG',
      distance: '42.6 km',
      region: 'domestic',
    },
    {
      type: '机场',
      name: '北京首都',
      sub: '首都机场',
      code: 'PEK',
      distance: '25.4 km',
      region: 'domestic',
    },
    {
      type: '机场',
      name: '北京大兴',
      sub: '大兴机场',
      code: 'PKX',
      distance: '46.1 km',
      region: 'domestic',
    },
    {
      type: '机场',
      name: '成都天府',
      sub: '天府机场',
      code: 'TFU',
      distance: '50.3 km',
      region: 'domestic',
    },
    {
      type: '机场',
      name: '香港国际',
      sub: '香港机场',
      code: 'HKG',
      distance: '34.0 km',
      region: 'international',
    },
    {
      type: '机场',
      name: '东京成田',
      sub: '成田机场',
      code: 'NRT',
      distance: '63.8 km',
      region: 'international',
    },
  ];

  const cityState = { region: 'domestic', query: '', target: 'origin' };

  function flatCities(region) {
    const groups = CITY_GROUPS[region] || {};
    return Object.entries(groups).flatMap(([letter, cities]) =>
      cities.map(([name, code]) => ({ letter, name, code })),
    );
  }

  function cityButton(city) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cw-city__item';
    button.dataset.city = city.name;
    button.dataset.code = city.code;
    const name = document.createElement('b');
    name.textContent = city.name;
    const code = document.createElement('span');
    code.className = 'cw-city__code';
    code.textContent = city.code;
    button.append(name, code);
    return button;
  }

  function renderCities() {
    const results = $('#city-results');
    const alphabet = $('#city-alphabet');
    const count = $('[data-city-count]');
    const search = $('#city-search');
    if (!results || !alphabet) return;

    const query = cityState.query.trim().toLowerCase();
    const all = flatCities(cityState.region);
    const filtered = all.filter(
      (city) =>
        !query ||
        city.name.toLowerCase().includes(query) ||
        city.code.toLowerCase().includes(query),
    );
    const byLetter = new Map();
    filtered.forEach((city) => {
      if (!byLetter.has(city.letter)) byLetter.set(city.letter, []);
      byLetter.get(city.letter).push(city);
    });

    results.replaceChildren();

    if (!query) {
      const hot = document.createElement('div');
      hot.className = 'cw-city__hot';
      hot.setAttribute('role', 'group');
      hot.setAttribute('aria-label', '热门城市');
      HOT_CITIES[cityState.region].forEach(([name, code]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.city = name;
        button.dataset.code = code;
        button.textContent = name;
        hot.append(button);
      });
      results.append(hot);
    }

    for (const [letter, cities] of [...byLetter.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const section = document.createElement('section');
      section.className = 'cw-city__group';
      section.id = `city-group-${letter}`;
      section.setAttribute('aria-labelledby', `city-group-title-${letter}`);
      const heading = document.createElement('h3');
      heading.id = `city-group-title-${letter}`;
      heading.textContent = letter;
      const grid = document.createElement('div');
      grid.className = 'cw-city__grid';
      cities.forEach((city) => {
        grid.append(cityButton(city));
      });
      section.append(heading, grid);
      results.append(section);
    }

    if (!filtered.length) {
      const empty = document.createElement('p');
      empty.className = 'cw-city__empty';
      empty.textContent = `没有找到“${cityState.query.trim()}”。试试城市名或三字码，例如 上海 或 SHA。`;
      results.append(empty);
    }

    count.textContent = `${filtered.length} 个结果`;

    alphabet.replaceChildren();
    for (let index = 65; index <= 90; index += 1) {
      const letter = String.fromCharCode(index);
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = letter;
      button.disabled = !byLetter.has(letter);
      button.setAttribute('aria-label', `跳转到 ${letter}`);
      button.addEventListener('click', () => {
        document
          .getElementById(`city-group-${letter}`)
          ?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
      alphabet.append(button);
    }

    if (search && search.value !== cityState.query) search.value = cityState.query;
  }

  function setupCityPicker() {
    const dialog = $('#city-dialog');
    const search = $('#city-search');
    const title = $('#city-dialog-title');
    if (!dialog || !search || !title) return;

    function open(target) {
      cityState.target = target;
      cityState.query = '';
      search.value = '';
      title.textContent = target === 'destination' ? '选择到达城市' : '选择出发城市';
      renderCities();
      openDialog(dialog);
      window.setTimeout(() => search.focus(), 0);
    }

    $$('[data-city-target]').forEach((field) => {
      field.addEventListener('click', () => open(field.dataset.cityTarget));
    });
    $$('[data-open-city]').forEach((button) => {
      button.addEventListener('click', () => open(button.dataset.openCity));
    });

    search.addEventListener('input', () => {
      cityState.query = search.value;
      renderCities();
    });

    $$('[data-region]', dialog).forEach((button) => {
      button.addEventListener('click', () => {
        cityState.region = button.dataset.region;
        $$('[data-region]', dialog).forEach((item) => {
          item.setAttribute('aria-pressed', String(item === button));
        });
        renderCities();
      });
    });

    dialog.addEventListener('click', (event) => {
      const button = event.target.closest('[data-city]');
      if (!button) return;
      const city = { name: button.dataset.city, code: button.dataset.code };
      if (cityState.target === 'origin' || cityState.target === 'destination') {
        searchState[cityState.target] = city;
        paintCityField(cityState.target, city);
      }
      closeDialog(dialog);
      toast(`已选择 ${city.name}（${city.code}），未提交查询。`);
    });
  }

  function setupCitySuggestions() {
    const root = $('[data-city-suggestions]');
    if (!root) return;
    const input = $('input', root);
    const list = $('[data-suggestions]', root);
    const count = $('[data-suggestion-count]', root);
    if (!input || !list) return;
    let region = 'domestic';

    function render() {
      const query = input.value.trim().toLowerCase();
      const cities = flatCities(region)
        .filter(
          (city) =>
            !query ||
            city.name.toLowerCase().includes(query) ||
            city.code.toLowerCase().includes(query),
        )
        .slice(0, 6)
        .map((city) => ({
          type: '城市',
          name: city.name,
          sub: '',
          code: city.code,
          distance: '',
        }));
      const airports = SUGGESTION_AIRPORTS.filter(
        (airport) =>
          airport.region === region &&
          (!query ||
            airport.name.toLowerCase().includes(query) ||
            airport.code.toLowerCase().includes(query)),
      ).slice(0, 4);
      const rows = [...cities, ...airports];

      list.replaceChildren();
      if (!rows.length) {
        const empty = document.createElement('p');
        empty.className = 'cw-suggest__empty';
        empty.textContent = `没有找到“${input.value.trim()}”。试试城市名或三字码，例如 上海 或 SHA。`;
        list.append(empty);
      } else {
        rows.forEach((row) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'cw-suggest__row';
          button.innerHTML = `<span class="cw-suggest__type">${row.type}</span><b>${row.name}</b>${row.sub ? `<span class="cw-suggest__sub">${row.sub}</span>` : ''}${row.distance ? `<span class="cw-suggest__km">距离 ${row.distance}</span>` : ''}<code>${row.code}</code>`;
          button.addEventListener('click', () => {
            input.value = `${row.name} ${row.code}`;
            toast(`已选择 ${row.name}（${row.code}），未提交查询。`);
          });
          list.append(button);
        });
      }
      count.textContent = `${rows.length} 个结果`;
    }

    $$('[data-suggest-region]', root).forEach((button) => {
      button.addEventListener('click', () => {
        region = button.dataset.suggestRegion;
        $$('[data-suggest-region]', root).forEach((item) => {
          item.setAttribute('aria-pressed', String(item === button));
        });
        render();
      });
    });
    input.addEventListener('input', render);
    render();
  }

  /* Calendar: month view + year/month view, range selection, keyboard arrows. */
  let dateCalendarState = null;
  let dateApply = null;

  function renderCalendar(host, state, options = {}) {
    host.replaceChildren();
    const root = document.createElement('div');
    root.className = 'cw-cal';
    root.dataset.mode = state.mode;

    const head = document.createElement('div');
    head.className = 'cw-cal__head';
    const nav = document.createElement('div');
    nav.className = 'cw-cal__nav';
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'cw-icon-btn';
    prev.textContent = '‹';
    prev.setAttribute('aria-label', state.mode === 'months' ? '上一年' : '上个月');
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'cw-icon-btn';
    next.textContent = '›';
    next.setAttribute('aria-label', state.mode === 'months' ? '下一年' : '下个月');

    const range = document.createElement('p');
    range.className = 'cw-cal__range';
    range.setAttribute('aria-live', 'polite');
    range.textContent = calendarRangeText(state);

    if (state.mode === 'months') {
      const year = document.createElement('p');
      year.className = 'cw-cal__range';
      year.textContent = `${state.view.getFullYear()} 年`;
      nav.append(prev);
      head.append(nav, year, next);
    } else {
      head.append(prev, range, next);
    }

    root.append(head);

    if (state.mode === 'months') {
      const grid = document.createElement('div');
      grid.className = 'cw-monthgrid';
      for (let month = 0; month < 12; month += 1) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = `${month + 1} 月`;
        button.dataset.month = String(month);
        const current =
          state.view.getFullYear() === REAL_TODAY.getFullYear() && month === REAL_TODAY.getMonth();
        if (current) {
          button.classList.add('is-current');
          button.setAttribute('aria-label', `${month + 1} 月，本月`);
        }
        if (month === state.view.getMonth()) button.setAttribute('aria-pressed', 'true');
        grid.append(button);
      }
      root.append(grid);
    } else {
      const months = document.createElement('div');
      months.className = 'cw-cal__months';
      months.append(
        buildMonth(state, addMonths(state.view, 0)),
        buildMonth(state, addMonths(state.view, 1)),
      );
      root.append(months);

      const tabbable = $$('[data-date][tabindex="0"]', root);
      if (!tabbable.length) {
        const firstEnabled = $$('[data-date]', root).find((button) => !button.disabled);
        if (firstEnabled) firstEnabled.tabIndex = 0;
      }
    }

    const foot = document.createElement('div');
    foot.className = 'cw-cal__foot';

    if (options.dialog) {
      const note = document.createElement('p');
      note.className = 'cw-form-note';
      note.dataset.calNote = '';
      note.setAttribute('role', 'status');
      note.textContent = state.message || calendarRangeText(state);
      const actions = document.createElement('div');
      actions.className = 'cw-cal__foot-right';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'cw-btn cw-btn--ghost cw-btn--sm';
      cancel.dataset.calCancel = '';
      cancel.textContent = '取消';
      const apply = document.createElement('button');
      apply.type = 'button';
      apply.className = 'cw-btn cw-btn--primary cw-btn--sm';
      apply.dataset.calApply = '';
      apply.textContent = '确认日期';
      actions.append(cancel, apply);
      foot.append(note, actions);
    } else {
      const left = document.createElement('div');
      left.className = 'cw-cal__foot-left';
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'cw-link';
      reset.dataset.calReset = '';
      reset.textContent = '回到今天';
      const oneWay = document.createElement('label');
      oneWay.className = 'cw-check';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = state.oneWay;
      checkbox.dataset.calOneway = '';
      oneWay.append(checkbox, document.createTextNode('单程'));
      left.append(reset, oneWay);

      const right = document.createElement('div');
      right.className = 'cw-cal__foot-right';
      const hint = document.createElement('span');
      hint.className = 'cw-cal__hint';
      hint.textContent = state.message || calendarRangeText(state);
      hint.setAttribute('aria-live', 'polite');
      right.append(hint);
      foot.append(left, right);
    }

    root.append(foot);

    prev.addEventListener('click', () => {
      state.view =
        state.mode === 'months'
          ? new Date(state.view.getFullYear() - 1, 0, 1)
          : addMonths(state.view, -1);
      state.focusDate = startOfMonth(state.view);
      renderCalendar(host, state, options);
    });
    next.addEventListener('click', () => {
      state.view =
        state.mode === 'months'
          ? new Date(state.view.getFullYear() + 1, 0, 1)
          : addMonths(state.view, 1);
      state.focusDate = startOfMonth(state.view);
      renderCalendar(host, state, options);
    });

    root.addEventListener('click', (event) => {
      const monthButton = event.target.closest('[data-month]');
      if (monthButton) {
        state.mode = 'days';
        state.view = new Date(state.view.getFullYear(), Number(monthButton.dataset.month), 1);
        state.focusDate = startOfMonth(state.view);
        renderCalendar(host, state, options);
        return;
      }

      const dayButton = event.target.closest('[data-date]');
      if (dayButton && !dayButton.disabled) {
        selectDay(state, parseISO(dayButton.dataset.date));
        renderCalendar(host, state, options);
        requestAnimationFrame(() =>
          host.querySelector(`[data-date="${iso(state.focusDate)}"]`)?.focus(),
        );
        return;
      }

      if (event.target.closest('[data-cal-reset]')) {
        state.start = MIN_DATE;
        state.end = state.oneWay ? null : addDays(MIN_DATE, 4);
        state.view = startOfMonth(MIN_DATE);
        state.focusDate = MIN_DATE;
        state.message = '';
        renderCalendar(host, state, options);
        return;
      }

      if (event.target.closest('[data-cal-cancel]')) {
        closeDialog($('#date-dialog'));
        return;
      }

      if (event.target.closest('[data-cal-apply]')) {
        if (!state.start) {
          state.message = '请先选择出发日期。';
          renderCalendar(host, state, options);
          return;
        }
        if (!state.oneWay && !state.end) {
          state.message = '请选择返程日期，或切换为单程。';
          renderCalendar(host, state, options);
          return;
        }
        dateApply?.(state.start, state.oneWay ? null : state.end);
        closeDialog($('#date-dialog'));
      }
    });

    const monthTitle = root.querySelectorAll('[data-cal-months]');
    monthTitle.forEach((button) => {
      button.addEventListener('click', () => {
        state.mode = 'months';
        renderCalendar(host, state, options);
      });
    });

    const oneWayToggle = root.querySelector('[data-cal-oneway]');
    oneWayToggle?.addEventListener('change', () => {
      state.oneWay = oneWayToggle.checked;
      if (state.oneWay) state.end = null;
      state.message = '';
      renderCalendar(host, state, options);
    });

    root.addEventListener('keydown', (event) => {
      const dayButton = event.target.closest('[data-date]');
      if (!dayButton) return;
      const date = parseISO(dayButton.dataset.date);
      let amount = 0;
      if (event.key === 'ArrowLeft') amount = -1;
      if (event.key === 'ArrowRight') amount = 1;
      if (event.key === 'ArrowUp') amount = -7;
      if (event.key === 'ArrowDown') amount = 7;
      if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault();
        const direction = event.key === 'PageUp' ? -1 : 1;
        const targetMonth = addMonths(startOfMonth(date), direction);
        const lastDay = new Date(
          targetMonth.getFullYear(),
          targetMonth.getMonth() + 1,
          0,
        ).getDate();
        const target = new Date(
          targetMonth.getFullYear(),
          targetMonth.getMonth(),
          Math.min(date.getDate(), lastDay),
        );
        state.view = startOfMonth(targetMonth);
        state.focusDate = target;
        renderCalendar(host, state, options);
        requestAnimationFrame(() => host.querySelector(`[data-date="${iso(target)}"]`)?.focus());
        return;
      }
      if (!amount) return;
      event.preventDefault();
      const target = addDays(date, amount);
      const visible = host.querySelector(`[data-date="${iso(target)}"]`);
      if (visible && !visible.disabled) {
        $$('[data-date]', host).forEach((button) => {
          button.tabIndex = -1;
        });
        visible.tabIndex = 0;
        state.focusDate = target;
        visible.focus();
      } else if (target >= MIN_DATE && target <= MAX_DATE) {
        state.view = startOfMonth(target);
        state.focusDate = target;
        renderCalendar(host, state, options);
        requestAnimationFrame(() => host.querySelector(`[data-date="${iso(target)}"]`)?.focus());
      }
    });

    host.append(root);
  }

  function selectDay(state, date) {
    state.message = '';
    if (state.oneWay) {
      state.start = date;
      state.end = null;
    } else if (!state.start || (state.start && state.end)) {
      state.start = date;
      state.end = null;
    } else if (date < state.start) {
      const previous = state.start;
      state.start = date;
      state.end = previous;
      state.message = '已自动交换出发与返回日期。';
    } else {
      state.end = date;
    }
    state.focusDate = date;
  }

  function calendarRangeText(state) {
    if (!state.start) return '请选择出发日期';
    if (state.oneWay) return `单程 · ${formatCN(state.start)}`;
    if (!state.end) return `${formatCN(state.start)} – 请选择返程`;
    return `${formatCN(state.start)} – ${formatCN(state.end)} · 共 ${daysBetween(state.start, state.end)} 天`;
  }

  function buildMonth(state, monthDate) {
    const year = monthDate.getFullYear();
    const month = monthDate.getMonth();
    const wrapper = document.createElement('div');
    wrapper.className = 'cw-cal__month';

    const monthHead = document.createElement('div');
    monthHead.className = 'cw-cal__month-head';
    const title = document.createElement('button');
    title.type = 'button';
    title.className = 'cw-cal__month-title';
    title.dataset.calMonths = '';
    title.setAttribute('aria-label', `选择 ${year} 年 ${month + 1} 月`);
    title.textContent = `${year} 年 ${month + 1} 月`;
    const current = year === REAL_TODAY.getFullYear() && month === REAL_TODAY.getMonth();
    const tag = document.createElement('span');
    tag.className = 'cw-cal__month-tag';
    tag.textContent = current ? '本月' : `${month + 1} 月`;
    monthHead.append(title, tag);
    wrapper.append(monthHead);

    const table = document.createElement('table');
    const caption = document.createElement('caption');
    caption.className = 'cw-sr';
    caption.textContent = `${year} 年 ${month + 1} 月，每日低价与选择状态`;
    table.append(caption);

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    ['一', '二', '三', '四', '五', '六', '日'].forEach((day) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = day;
      headRow.append(th);
    });
    thead.append(headRow);
    table.append(thead);

    const tbody = document.createElement('tbody');
    const first = new Date(year, month, 1);
    const offset = (first.getDay() + 6) % 7;
    const total = new Date(year, month + 1, 0).getDate();
    let row = document.createElement('tr');

    for (let index = 0; index < offset; index += 1) row.append(document.createElement('td'));

    for (let day = 1; day <= total; day += 1) {
      const date = new Date(year, month, day);
      const cell = document.createElement('td');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cw-cal__day';
      button.dataset.date = iso(date);
      button.tabIndex = sameDay(date, state.focusDate) ? 0 : -1;
      const isStart = sameDay(date, state.start);
      const isEnd = sameDay(date, state.end);
      const inRange = Boolean(state.start && state.end && date > state.start && date < state.end);
      const disabled = date < MIN_DATE || date > MAX_DATE;
      const weekend = date.getDay() === 0 || date.getDay() === 6;
      if (isStart) button.classList.add('is-start');
      if (isEnd) button.classList.add('is-end');
      if (inRange) button.classList.add('is-in-range');
      if (sameDay(date, REAL_TODAY)) button.classList.add('is-today');
      if (weekend) button.classList.add('is-weekend');
      if (disabled) button.disabled = true;
      if (isStart || isEnd) button.setAttribute('aria-pressed', 'true');
      button.setAttribute(
        'aria-label',
        `${formatCN(date)} ${WEEKDAYS[date.getDay()]}${disabled ? '，不可选' : `，¥${priceFor(date)}`}${inRange ? '，区间内' : ''}${isStart ? '，出发日期' : ''}${isEnd ? '，返回日期' : ''}`,
      );

      const number = document.createElement('span');
      number.className = 'cw-cal__num';
      number.textContent = String(day);
      const price = document.createElement('span');
      price.className = 'cw-cal__price';
      price.textContent = `¥${priceFor(date)}`;
      button.append(number, price);
      cell.append(button);
      row.append(cell);

      if ((offset + day) % 7 === 0 || day === total) {
        tbody.append(row);
        row = document.createElement('tr');
      }
    }

    table.append(tbody);
    wrapper.append(table);
    return wrapper;
  }

  function setupInlineCalendar() {
    const host = $('[data-calendar-demo]');
    if (!host) return;
    const start = parseISO(host.dataset.start || '2026-12-04');
    const end = host.dataset.end ? parseISO(host.dataset.end) : null;
    const state = {
      start,
      end,
      view: startOfMonth(start),
      mode: host.dataset.view === 'months' ? 'months' : 'days',
      oneWay: false,
      focusDate: start,
      message: '',
    };
    renderCalendar(host, state);
  }

  function openDateDialog({ start, end, oneWay, title, onApply }) {
    const dialog = $('#date-dialog');
    const host = $('#date-dialog-calendar');
    if (!dialog || !host) return;
    $('#date-dialog-title').textContent = title || '选择日期';
    dateCalendarState = {
      start,
      end,
      view: startOfMonth(start),
      mode: host.dataset.view === 'months' ? 'months' : 'days',
      oneWay,
      focusDate: start,
      message: '',
    };
    dateApply = (nextStart, nextEnd) => {
      onApply?.(nextStart, nextEnd);
      toast(`已选择 ${formatCN(nextStart)}${nextEnd ? ` 至 ${formatCN(nextEnd)}` : ''}（演示）。`);
    };
    renderCalendar(host, dateCalendarState, { dialog: true });
    openDialog(dialog);
  }

  /* Seven-day low fare matrix. */
  function setupLowFare() {
    const root = $('[data-lowfare]');
    if (!root) return;
    const table = $('table', root);
    const headRow = $('thead tr', table);
    const outBody = $('[data-lowfare-out]', root);
    const backBody = $('[data-lowfare-back]', root);
    if (!headRow || !outBody || !backBody) return;

    const start = parseISO('2026-12-04');
    const dates = Array.from({ length: 7 }, (_, index) => addDays(start, index));
    headRow.replaceChildren();
    const direction = document.createElement('th');
    direction.scope = 'col';
    direction.textContent = '方向';
    headRow.append(direction);
    dates.forEach((date) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${WEEKDAYS[date.getDay()]}`;
      headRow.append(th);
    });

    const selected = { out: null, back: null };

    function makeRow(label, directionKey, offset) {
      const row = document.createElement('tr');
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = label;
      row.append(th);
      const prices = dates.map((date) => priceFor(date, offset));
      const lowest = Math.min(...prices);
      dates.forEach((date, index) => {
        const cell = document.createElement('td');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cw-lowfare__cell';
        button.dataset.lowfare = '';
        button.dataset.direction = directionKey;
        button.dataset.date = iso(date);
        button.dataset.price = String(prices[index]);
        button.setAttribute(
          'aria-label',
          `${label} ${formatCN(date)} ¥${prices[index]}${prices[index] === lowest ? '，本行最低价' : ''}`,
        );
        if (prices[index] === lowest) {
          button.classList.add('is-lowest');
          const low = document.createElement('span');
          low.className = 'cw-lowfare__low';
          low.textContent = '低';
          button.append(low);
        }
        const price = document.createElement('span');
        price.className = 'cw-lowfare__price';
        price.textContent = `¥${prices[index]}`;
        button.prepend(price);
        cell.append(button);
        row.append(cell);
      });
      return row;
    }

    outBody.append(makeRow('去程', 'out', 0));
    backBody.append(makeRow('回程', 'back', 1));

    const note = $('.cw-lowfare__note', root);
    firstSelection('out', outBody);
    firstSelection('back', backBody);

    function firstSelection(key, body) {
      const first = $('[data-lowfare]', body);
      if (!first) return;
      first.classList.add('is-selected');
      selected[key] = {
        date: first.dataset.date,
        price: Number(first.dataset.price),
      };
      updateNote();
    }

    function updateNote() {
      if (!note || !selected.out || !selected.back) return;
      note.textContent = `已选：去程 ${formatCN(parseISO(selected.out.date))} ¥${selected.out.price} · 回程 ${formatCN(parseISO(selected.back.date))} ¥${selected.back.price} · 合计 ¥${selected.out.price + selected.back.price}。机票价格变动频繁，以实际成交价为准。演示数据。`;
    }

    root.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-lowfare]');
      if (!button) return;
      const directionKey = button.dataset.direction;
      const body = directionKey === 'out' ? outBody : backBody;
      $$('[data-lowfare]', body).forEach((item) => {
        item.classList.remove('is-selected');
      });
      button.classList.add('is-selected');
      selected[directionKey] = {
        date: button.dataset.date,
        price: Number(button.dataset.price),
      };
      updateNote();
    });
  }

  /* Booking steps: future steps are intentionally not clickable. */
  function setupSteps() {
    const root = $('[data-steps]');
    if (!root) return;
    const steps = $$('[data-step]', root);
    const status = $('[data-step-status]', root);
    const prev = $('[data-step-prev]', root);
    const next = $('[data-step-next]', root);
    if (!steps.length) return;
    const names = steps.map((step) => $('.cw-step__label', step).textContent);
    let current = 0;

    function render() {
      steps.forEach((step, index) => {
        step.classList.toggle('is-current', index === current);
        step.classList.toggle('is-done', index < current);
        step.classList.toggle('is-doable', index <= current);
        const button = $('button', step);
        button.disabled = index > current;
        if (index === current) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
        button.setAttribute(
          'aria-label',
          `第 ${index + 1} 步，${names[index]}${index < current ? '，已完成' : index === current ? '，当前步骤' : '，未开始'}`,
        );
      });
      if (status)
        status.textContent = `第 ${current + 1} 步，共 ${steps.length} 步 · ${names[current]}`;
      if (prev) prev.disabled = current === 0;
      if (next) next.textContent = current === steps.length - 1 ? '提交订单' : '下一步';
    }

    steps.forEach((step, index) => {
      $('button', step).addEventListener('click', () => {
        if (index > current) return;
        current = index;
        render();
      });
    });

    prev?.addEventListener('click', () => {
      if (current > 0) {
        current -= 1;
        render();
      }
    });

    next?.addEventListener('click', () => {
      if (current === steps.length - 1) {
        toast('演示界面不会提交订单，也不会进入支付。');
        return;
      }
      current += 1;
      render();
    });

    render();
  }

  /* Fare conditions: adult/infant switch updates the table and caption. */
  const FARE_RULES = {
    adult: {
      label: '成人',
      change: ['¥200', '¥300', '¥500'],
      refund: ['¥400', '¥600', '不可退款'],
      endorse: ['不可签转', '¥300', '不可签转'],
    },
    infant: {
      label: '婴儿',
      change: ['免费', '免费', '¥200'],
      refund: ['免费', '¥200', '不可退款'],
      endorse: ['不可签转', '不可签转', '不可签转'],
    },
  };

  function setupFareConditions() {
    const root = $('[data-fare-conditions]');
    if (!root) return;
    const buttons = $$('[data-mode]', root);
    const caption = $('#fare-table-caption');
    const confirm = $('[data-confirm-fare]', root);

    function apply(mode) {
      const rule = FARE_RULES[mode] || FARE_RULES.adult;
      buttons.forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
      });
      for (const key of ['change', 'refund', 'endorse']) {
        rule[key].forEach((value, index) => {
          const cell = $(`[data-fare-cell="${key}-${index + 1}"]`, root);
          if (cell) cell.textContent = value;
        });
      }
      if (caption) caption.textContent = `${rule.label}特惠经济舱退改签收费`;
      toast(`已切换为${rule.label}运价条件（演示）。`);
    }

    buttons.forEach((button) => {
      button.addEventListener('click', () => apply(button.dataset.mode));
    });
    confirm?.addEventListener('click', () => toast('演示：运价条件已记录，未锁价、未出票。'));
  }

  function setupFareProducts() {
    const root = $('[data-fare-products]');
    if (!root) return;
    const radios = $$('input[name="fare-product"]', root);
    const name = $('[data-fare-name]', root);
    const total = $('[data-fare-total]', root);
    if (!name || !total) return;
    total.setAttribute('aria-live', 'polite');

    function sync() {
      const checked = radios.find((radio) => radio.checked);
      if (!checked) {
        name.textContent = '悠享经济舱';
        total.textContent = '¥680';
        return;
      }
      const card = checked.closest('.cw-fare-card');
      const label = $('.cw-fare-card__head strong', card)?.textContent || '已选产品';
      const price = Number(checked.dataset.price);
      name.textContent = label;
      total.textContent = `¥${price.toLocaleString('zh-CN')}`;
    }

    radios.forEach((radio) => {
      radio.addEventListener('change', sync);
    });

    $('[data-cabin-select]', root)?.addEventListener('click', () => {
      radios.forEach((radio) => {
        radio.checked = false;
      });
      name.textContent = '悠享经济舱';
      total.textContent = '¥680';
      toast('已选择悠享经济舱基础运价（演示）。');
    });

    sync();
  }

  function setupNotice() {
    $$('[data-notice-close]').forEach((button) => {
      button.addEventListener('click', () => {
        const notice = button.closest('[data-component="service-notice"]');
        notice?.remove();
      });
    });
  }

  function setupCabinProduct() {
    const root = $('[data-cabin-product]');
    if (!root) return;
    $('[data-cabin-select]', root)?.addEventListener('click', () => {
      toast('已选择悠享经济舱基础运价（演示）。');
    });
  }

  function init() {
    $$('[data-tabs]').forEach(setupTabs);
    setupDialogs();
    setupSearch();
    setupDemoForms();
    setupCityPicker();
    setupCitySuggestions();
    setupInlineCalendar();
    setupLowFare();
    setupSteps();
    setupFareConditions();
    setupFareProducts();
    setupCabinProduct();
    setupNotice();
  }

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
