(() => {
  const orig = window.__TAURI_INTERNALS__?.invoke;
  const demoTables = [
    {
      name: 'Sales', columns: [
        { name: 'OrderDate', data_type: 'DateTime' },
        { name: 'Region', data_type: 'String' },
        { name: 'Product', data_type: 'String' },
        { name: 'SalesAmount', data_type: 'Double' },
        { name: 'Quantity', data_type: 'Int64' },
      ],
      measures: [
        { name: 'Total Sales', expression: "SUM ( Sales[SalesAmount] )", description: 'Gross sales across all orders', format_string: '$#,0.00', display_folder: 'KPIs' },
        { name: 'Order Count', expression: "COUNTROWS ( Sales )", description: 'Number of sales orders', format_string: '#,0', display_folder: 'KPIs' },
        { name: 'Sales YTD', expression: "TOTALYTD ( [Total Sales], Sales[OrderDate] )", description: 'Year-to-date sales', format_string: '$#,0.00', display_folder: 'Time Intelligence' },
      ],
    },
    {
      name: 'Date', columns: [
        { name: 'Date', data_type: 'DateTime' },
        { name: 'Year', data_type: 'Int64' },
        { name: 'Month', data_type: 'String' },
      ], measures: [],
    },
    {
      name: 'Product', columns: [
        { name: 'ProductKey', data_type: 'Int64' },
        { name: 'Category', data_type: 'String' },
        { name: 'Subcategory', data_type: 'String' },
      ],
      measures: [
        { name: 'Distinct Products', expression: "DISTINCTCOUNT ( Product[ProductKey] )", description: 'Count of distinct products', format_string: '#,0', display_folder: '' },
      ],
    },
  ];

  const demoPackages = {
    'Time Intelligence Kit': { name: 'Time Intelligence Kit', version: '1.2.0', tags: ['time intelligence', 'dates'], authors: 'Nexus Community', updated: '2025-11-18', description: 'Common time intelligence measures with configurable fiscal calendars.' },
    'Financial Ratios': { name: 'Financial Ratios', version: '0.9.4', tags: ['finance', 'ratios'], authors: 'Power BI Toolkit', updated: '2025-10-02', description: 'Reusable profitability, liquidity and growth ratio measures.' },
    'Text Helpers': { name: 'Text Helpers', version: '2.0.1', tags: ['text', 'formatting'], authors: 'Nexus Community', updated: '2025-09-24', description: 'String cleanup, formatting and parsing helpers.' },
    'ABC Classification': { name: 'ABC Classification', version: '1.1.0', tags: ['analysis', 'classification'], authors: 'DAX Patterns', updated: '2025-08-30', description: 'Pareto and ABC classification helpers for product portfolios.' },
  };

  const demoArticles = [
    { id: '1', title: 'Nexus 2.1.8：DAX 函数参考与函数市场', digest: '508 个函数、双语说明与可复制示例，让 DAX 编写更快。', date: '2025-12-01', timestamp: 1764556800, order: 1, cover: '' },
    { id: '2', title: '用 AI 助手批量生成时间智能度量值', digest: '从自然语言需求到变更预览，再到人工审批，完整流程一次看懂。', date: '2025-11-20', timestamp: 1763587200, order: 1, cover: '' },
    { id: '3', title: 'Power BI 字段参数表的实战技巧', digest: '组合维度切换、动态标题与报表交互的常用模式。', date: '2025-11-05', timestamp: 1762272000, order: 1, cover: '' },
  ];

  const handler = async (cmd, args = {}) => {
    if (cmd === 'dax_list_functions') {
      const lang = String(args.lang || 'zh');
      const path = (lang === 'en' || lang === 'en-US') ? '/dax_functions_en.json' : '/dax_functions.json';
      const res = await fetch(path);
      const data = await res.json();
      const q = String(args.query || '').trim().toLowerCase();
      let group = String(args.group || '');
      const enToZh = { 'New DAX functions': '__new__', 'Aggregation': '聚合函数', 'Date and Time': '日期和时间函数', 'Filter': '筛选器函数', 'Financial': '财务函数', 'INFO': 'INFO 函数', 'Information': '信息函数', 'Logical': '逻辑函数', 'Math and Trig': '数学和三角函数', 'Other': '其他函数', 'Parent and Child': '父函数和子函数', 'Relationship': '关系函数', 'Statistical': '统计函数', 'Table Manipulation': '表操作函数', 'Text': '文本函数', 'Time Intelligence': '时间智能函数' };
      if (lang === 'en' || lang === 'en-US') group = enToZh[group] || group;
      const limit = Number(args.limit || 600) || 600;
      let funcs = Array.isArray(data.functions) ? data.functions.slice() : [];
      if (group && group !== '__all__') funcs = funcs.filter(f => f.group === group || (group === '__new__' && f.isNew));
      if (q) funcs = funcs.filter(f => String(f.name || '').toLowerCase().includes(q) || String(f.description || '').toLowerCase().includes(q));
      const counts = { all: data.functions.length, new: 0, groups: {} };
      for (const f of data.functions) {
        counts.groups[f.group] = (counts.groups[f.group] || 0) + 1;
        if (f.isNew) counts.new += 1;
      }
      const zhToEn = { '聚合函数': 'Aggregation', '日期和时间函数': 'Date and Time', '筛选器函数': 'Filter', '财务函数': 'Financial', 'INFO 函数': 'INFO', '信息函数': 'Information', '逻辑函数': 'Logical', '数学和三角函数': 'Math and Trig', '其他函数': 'Other', '父函数和子函数': 'Parent and Child', '关系函数': 'Relationship', '统计函数': 'Statistical', '表操作函数': 'Table Manipulation', '文本函数': 'Text', '时间智能函数': 'Time Intelligence' };
      // 与 Rust 端契约一致：counts.groups 键保持中文分组名（前端按 categories[].key 取数），
      // 英文模式下只本地化 functions[].group 与 categories[].name。
      let functions = funcs.slice(0, limit);
      let categories = data.meta || [];
      if (lang === 'en' || lang === 'en-US') {
        functions = functions.map(f => (f.group ? { ...f, group: zhToEn[f.group] || f.group } : f));
        categories = categories.map(m => (m.name === m.key || m.key === '__new__')
          ? { ...m, name: zhToEn[m.key] || (m.key === '__new__' ? 'New DAX functions' : m.key) }
          : m);
      }
      return { success: true, total: funcs.length, returned: Math.min(funcs.length, limit), truncated: funcs.length > limit, group, query: args.query || '', counts, functions, categories };
    }
    if (cmd === 'dax_categories') {
      const lang = String(args.lang || 'zh');
      const path = (lang === 'en' || lang === 'en-US') ? '/dax_functions_en.json' : '/dax_functions.json';
      const res = await fetch(path);
      const data = await res.json();
      return data.meta || [];
    }
    if (cmd === 'lib_market_tree') return { success: true, tree: { packages: demoPackages } };
    if (cmd === 'lib_packages') return { success: true, packages: Object.values(demoPackages) };
    if (cmd === 'lib_market_package') {
      const p = demoPackages[args.packageName || args.name] || Object.values(demoPackages)[0];
      return { success: true, package: { ...p, functions: [
        { name: 'Sales YTD', description: 'Year-to-date sales with fiscal calendar support.', version: '1.2.0' },
        { name: 'Sales YOY', description: 'Year-over-year sales comparison.', version: '1.2.0' },
        { name: 'Rolling 12M', description: 'Rolling 12-month total.', version: '1.1.0' },
        { name: 'MTD Sales', description: 'Month-to-date sales.', version: '1.1.0' },
      ] } };
    }
    if (cmd === 'lib_read') {
      return { success: true, packages: Object.values(demoPackages).map(p => ({ ...p, functions: [] })) };
    }
    if (cmd === 'remote_articles') return demoArticles;
    if (cmd === 'remote_article_status') return 0;
    if (cmd === 'remote_dashboard_config') return { intro: '真实应用中的案例看板与文章中心', dashboards: [] };
    if (cmd === 'remote_dashboard_status') return {};
    if (cmd === 'get_dashboard_config') return { intro: '真实应用中的案例看板与文章中心', dashboards: [] };
    if (cmd === 'xmla_connect') return { success: true, port: args.port || 64965, database: 'Sales Analytics', msg: 'Connected' };
    if (cmd === 'set_current_pbi_name') return { success: true };
    if (cmd === 'pbi_conn_args') return { port: 64965, catalog: 'Sales Analytics' };
    if (cmd === 'xmla_model_tree') return { success: true, catalog: 'Sales Analytics', table_count: demoTables.length, tables: demoTables };
    if (cmd === 'scan_ports') return [{ port: 64965, name: 'Sales Analytics.pbix' }];
    // 版本占位：真实应用里由 Cargo.toml 编译期注入（core::version_meta）。
    if (cmd === 'app_info') return { version: '0.0.0-dev', version_label: 'v0.0.0-dev', name: 'Nexus' };
    if (cmd === 'app_exit') return { success: true };
    if (cmd === 'config_get') return { theme_mode: 'light', language: localStorage.getItem('nexus_ui_lang') || 'zh' };
    if (typeof orig === 'function') return orig(cmd, args);
    throw new Error('No browser mock for ' + cmd);
  };
  window.__TAURI_INTERNALS__ = { invoke: handler, convertFileSrc: p => p };
  window.__nexusMockInstalled = true;
})();
