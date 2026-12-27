/*
 * DAX 函数参考目录（含中文分组、真实用法示例）
 * 由 build_dax_docs.cjs 基于 dax_functions.js 自动生成；字段：
 *   name / category(英文) / group(中文分组) / description / params / example / docs / isNew
 * 用途：① 模型视图 DAX 编辑器代码补全（读取 name/category/description/params）
 *       ② 新增的「DAX 函数」参考标签页（搜索 + 分组 + 示例 + 文档链接）
 */
window.DAX_CATEGORY_META = [
  {
    "key": "__new__",
    "name": "新的 DAX 函数",
    "desc": "这些函数是新的或已显著更新的现有函数。"
  },
  {
    "key": "聚合函数",
    "name": "聚合函数",
    "desc": "这些函数计算由表达式定义的列或表中所有行的计数、总和、平均值、最小值或最大值等值。"
  },
  {
    "key": "日期和时间函数",
    "name": "日期和时间函数",
    "desc": "DAX 中的这些函数类似于 Microsoft Excel 中的日期和时间函数。但是，DAX 函数基于 Microsoft SQL Server 使用的日期/时间数据类型。"
  },
  {
    "key": "筛选器函数",
    "name": "筛选器函数",
    "desc": "这些函数可帮助你返回特定数据类型、查找相关表中的值，以及按相关值进行筛选。查找函数的工作原理是使用表和它们之间的关系。使用筛选函数可以操纵数据上下文来创建动态计算。"
  },
  {
    "key": "财务函数",
    "name": "财务函数",
    "desc": "这些函数用于执行财务计算的公式，例如净现值和回报率。"
  },
  {
    "key": "INFO 函数",
    "name": "INFO 函数",
    "desc": "这些函数返回有关语义模型的元数据，例如表、列、关系和计算 DAX 公式。它们可以帮助你了解和记录模型。它们基于 Analysis Services 中的动态管理视图（DMV）库，这些库已修改为充当 DAX 函数。"
  },
  {
    "key": "信息函数",
    "name": "信息函数",
    "desc": "这些函数查看作为另一个函数的参数提供的表或列，并返回值是否与预期类型匹配。例如，如果引用的值包含错误，ISERROR 函数将返回 TRUE。"
  },
  {
    "key": "逻辑函数",
    "name": "逻辑函数",
    "desc": "这些函数返回有关表达式中的值的信息。例如，TRUE 函数可让你知道正在计算的表达式是否返回 TRUE 值。"
  },
  {
    "key": "数学和三角函数",
    "name": "数学和三角函数",
    "desc": "DAX 中的数学函数类似于 Excel 的数学和三角函数。但是，DAX 函数使用的数值数据类型存在一些差异。"
  },
  {
    "key": "其他函数",
    "name": "其他函数",
    "desc": "这些函数执行无法由其他函数所属的任何类别定义的唯一操作。"
  },
  {
    "key": "父函数和子函数",
    "name": "父函数和子函数",
    "desc": "这些函数可帮助用户管理在其数据模型中显示为父/子层次结构的数据。"
  },
  {
    "key": "关系函数",
    "name": "关系函数",
    "desc": "这些函数用于管理和利用表之间的关系。例如，可以指定要在计算中使用的特定关系。"
  },
  {
    "key": "统计函数",
    "name": "统计函数",
    "desc": "这些函数计算与统计分布和概率相关的值，例如标准偏差和排列数。"
  },
  {
    "key": "表操作函数",
    "name": "表操作函数",
    "desc": "这些函数返回表或操作现有表。"
  },
  {
    "key": "文本函数",
    "name": "文本函数",
    "desc": "使用这些函数，可以返回字符串的一部分、搜索字符串中的文本或连接字符串值。其他函数用于控制日期、时间和数字的格式。"
  },
  {
    "key": "时间智能函数",
    "name": "时间智能函数",
    "desc": "这些函数可帮助你创建使用有关日历和日期的内置知识的计算。通过将时间和日期范围与聚合或计算结合使用，可以在可比较的时间段内为销售、库存等生成有意义的比较。"
  }
];

window.DAX_FUNCTION_LIBRARY = [
  {
    "name": "SUM",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对列中所有数值求和。",
    "params": "SUM ( <ColumnName> )",
    "example": "-- 计算销售额合计（示例数据在查询内构造，无需模型表）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 } } )\nEVALUATE\n    ROW ( \"总销售额\", SUM ( Sales[Amount] ) )",
    "docs": "https://dax.guide/sum/",
    "examples": [
      {
        "code": "-- 计算销售额合计（示例数据在查询内构造，无需模型表）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 } } )\nEVALUATE\n    ROW ( \"总销售额\", SUM ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SUMX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表的每一行计算表达式后再求和。",
    "params": "SUMX ( <Table>, <Expression> )",
    "example": "-- 逐行计算金额乘以数量后再求和\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Amount\", INTEGER, \"Quantity\", INTEGER, { { 100, 2 }, { 200, 3 } } )\nEVALUATE\n    ROW ( \"总金额\", SUMX ( Sales, Sales[Amount] * Sales[Quantity] ) )",
    "docs": "https://dax.guide/sumx/",
    "examples": [
      {
        "code": "-- 逐行计算金额乘以数量后再求和\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Amount\", INTEGER, \"Quantity\", INTEGER, { { 100, 2 }, { 200, 3 } } )\nEVALUATE\n    ROW ( \"总金额\", SUMX ( Sales, Sales[Amount] * Sales[Quantity] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "AVERAGE",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "计算列中数值的平均值。",
    "params": "AVERAGE ( <ColumnName> )",
    "example": "-- 计算销售额列的平均值\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 } } )\nEVALUATE\n    ROW ( \"平均销售额\", AVERAGE ( Sales[Amount] ) )",
    "docs": "https://dax.guide/average/",
    "examples": [
      {
        "code": "-- 计算销售额列的平均值\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 } } )\nEVALUATE\n    ROW ( \"平均销售额\", AVERAGE ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "AVERAGEX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计算表达式后求平均值。",
    "params": "AVERAGEX ( <Table>, <Expression> )",
    "example": "-- 计算每行净额（金额减成本）的均值\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Amount\", INTEGER, \"Cost\", INTEGER, { { 100, 60 }, { 200, 150 } } )\nEVALUATE\n    ROW ( \"平均净额\", AVERAGEX ( Sales, Sales[Amount] - Sales[Cost] ) )",
    "docs": "https://dax.guide/averagex/",
    "examples": [
      {
        "code": "-- 计算每行净额（金额减成本）的均值\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Amount\", INTEGER, \"Cost\", INTEGER, { { 100, 60 }, { 200, 150 } } )\nEVALUATE\n    ROW ( \"平均净额\", AVERAGEX ( Sales, Sales[Amount] - Sales[Cost] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "AVERAGEA",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "把文本和逻辑值也纳入求平均值。",
    "params": "AVERAGEA ( <ColumnName> )",
    "example": "-- 求平均时逻辑值也参与计算：TRUE 记为 1，FALSE 记为 0\nDEFINE\n    TABLE Sales = DATATABLE ( \"IsBigDeal\", BOOLEAN, { { TRUE }, { FALSE }, { TRUE } } )\nEVALUATE\n    ROW ( \"大额占比\", AVERAGEA ( Sales[IsBigDeal] ) )",
    "docs": "https://dax.guide/averagea/",
    "examples": [
      {
        "code": "-- 求平均时逻辑值也参与计算：TRUE 记为 1，FALSE 记为 0\nDEFINE\n    TABLE Sales = DATATABLE ( \"IsBigDeal\", BOOLEAN, { { TRUE }, { FALSE }, { TRUE } } )\nEVALUATE\n    ROW ( \"大额占比\", AVERAGEA ( Sales[IsBigDeal] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MIN",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回列中的最小值。",
    "params": "MIN ( <ColumnNameOrScalar1> [, <Scalar2>] )",
    "example": "-- 取销售额列中的最小值\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 300 }, { 100 }, { 200 } } )\nEVALUATE\n    ROW ( \"最小值\", MIN ( Sales[Amount] ) )",
    "docs": "https://dax.guide/min/",
    "examples": [
      {
        "code": "-- 取销售额列中的最小值\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 300 }, { 100 }, { 200 } } )\nEVALUATE\n    ROW ( \"最小值\", MIN ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MINX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计算表达式后返回最小值。",
    "params": "MINX ( <Table>, <Expression> [, <Variant>] )",
    "example": "-- 求各订单净额中的最小值\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Amount\", INTEGER, \"Cost\", INTEGER, { { 100, 60 }, { 200, 150 } } )\nEVALUATE\n    ROW ( \"最小净额\", MINX ( Sales, Sales[Amount] - Sales[Cost] ) )",
    "docs": "https://dax.guide/minx/",
    "examples": [
      {
        "code": "-- 求各订单净额中的最小值\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Amount\", INTEGER, \"Cost\", INTEGER, { { 100, 60 }, { 200, 150 } } )\nEVALUATE\n    ROW ( \"最小净额\", MINX ( Sales, Sales[Amount] - Sales[Cost] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MAX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回列中的最大值。",
    "params": "MAX ( <ColumnNameOrScalar1> [, <Scalar2>] )",
    "example": "-- 取销售额列中的最大值\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 300 }, { 100 }, { 200 } } )\nEVALUATE\n    ROW ( \"最大值\", MAX ( Sales[Amount] ) )",
    "docs": "https://dax.guide/max/",
    "examples": [
      {
        "code": "-- 取销售额列中的最大值\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 300 }, { 100 }, { 200 } } )\nEVALUATE\n    ROW ( \"最大值\", MAX ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MAXX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计算表达式后返回最大值。",
    "params": "MAXX ( <Table>, <Expression> [, <Variant>] )",
    "example": "-- 求各订单净额中的最大值\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Amount\", INTEGER, \"Cost\", INTEGER, { { 100, 60 }, { 200, 150 } } )\nEVALUATE\n    ROW ( \"最大净额\", MAXX ( Sales, Sales[Amount] - Sales[Cost] ) )",
    "docs": "https://dax.guide/maxx/",
    "examples": [
      {
        "code": "-- 求各订单净额中的最大值\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Amount\", INTEGER, \"Cost\", INTEGER, { { 100, 60 }, { 200, 150 } } )\nEVALUATE\n    ROW ( \"最大净额\", MAXX ( Sales, Sales[Amount] - Sales[Cost] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COUNT",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "统计列中数值的个数。",
    "params": "COUNT ( <ColumnName> )",
    "example": "-- 统计销售额列中数值行数（空值不计）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { BLANK () }, { 300 } } )\nEVALUATE\n    ROW ( \"计数\", COUNT ( Sales[Amount] ) )",
    "docs": "https://dax.guide/count/",
    "examples": [
      {
        "code": "-- 统计销售额列中数值行数（空值不计）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { BLANK () }, { 300 } } )\nEVALUATE\n    ROW ( \"计数\", COUNT ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COUNTA",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "统计列中非空值的个数。",
    "params": "COUNTA ( <ColumnName> )",
    "example": "-- 统计产品颜色列中非空行数\nDEFINE\n    TABLE Product = DATATABLE ( \"Color\", STRING, { { \"红\" }, { BLANK () }, { \"蓝\" } } )\nEVALUATE\n    ROW ( \"非空计数\", COUNTA ( Product[Color] ) )",
    "docs": "https://dax.guide/counta/",
    "examples": [
      {
        "code": "-- 统计产品颜色列中非空行数\nDEFINE\n    TABLE Product = DATATABLE ( \"Color\", STRING, { { \"红\" }, { BLANK () }, { \"蓝\" } } )\nEVALUATE\n    ROW ( \"非空计数\", COUNTA ( Product[Color] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COUNTAX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计值后统计非空结果数。",
    "params": "COUNTAX ( <Table>, <Expression> )",
    "example": "-- 统计各订单中表达式结果非空的数量\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Amount\", INTEGER, \"Cost\", INTEGER, { { 100, 60 }, { 200, 150 } } )\nEVALUATE\n    ROW ( \"非空计数\", COUNTAX ( Sales, Sales[Amount] - Sales[Cost] ) )",
    "docs": "https://dax.guide/countax/",
    "examples": [
      {
        "code": "-- 统计各订单中表达式结果非空的数量\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Amount\", INTEGER, \"Cost\", INTEGER, { { 100, 60 }, { 200, 150 } } )\nEVALUATE\n    ROW ( \"非空计数\", COUNTAX ( Sales, Sales[Amount] - Sales[Cost] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COUNTBLANK",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "统计列中空白单元格的个数。",
    "params": "COUNTBLANK ( <ColumnName> )",
    "example": "-- 统计折扣列为空的行数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Discount\", DOUBLE, { { 0.1 }, { BLANK () }, { 0.3 } } )\nEVALUATE\n    ROW ( \"空值数\", COUNTBLANK ( Sales[Discount] ) )",
    "docs": "https://dax.guide/countblank/",
    "examples": [
      {
        "code": "-- 统计折扣列为空的行数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Discount\", DOUBLE, { { 0.1 }, { BLANK () }, { 0.3 } } )\nEVALUATE\n    ROW ( \"空值数\", COUNTBLANK ( Sales[Discount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COUNTROWS",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回表的行数。",
    "params": "COUNTROWS ( [<Table>] )",
    "example": "-- 统计销售表的行数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 } } )\nEVALUATE\n    ROW ( \"行数\", COUNTROWS ( Sales ) )",
    "docs": "https://dax.guide/countrows/",
    "examples": [
      {
        "code": "-- 统计销售表的行数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 } } )\nEVALUATE\n    ROW ( \"行数\", COUNTROWS ( Sales ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DISTINCTCOUNT",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "统计列中去重后的非空值个数。",
    "params": "DISTINCTCOUNT ( <ColumnName> )",
    "example": "-- 统计出现过的不同产品数\nDEFINE\n    TABLE Sales = DATATABLE ( \"ProductKey\", STRING, { { \"P1\" }, { \"P2\" }, { \"P1\" } } )\nEVALUATE\n    ROW ( \"产品数\", DISTINCTCOUNT ( Sales[ProductKey] ) )",
    "docs": "https://dax.guide/distinctcount/",
    "examples": [
      {
        "code": "-- 统计出现过的不同产品数\nDEFINE\n    TABLE Sales = DATATABLE ( \"ProductKey\", STRING, { { \"P1\" }, { \"P2\" }, { \"P1\" } } )\nEVALUATE\n    ROW ( \"产品数\", DISTINCTCOUNT ( Sales[ProductKey] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DISTINCTCOUNTNOBLANK",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "统计列中去重值个数并忽略空白。",
    "params": "DISTINCTCOUNTNOBLANK ( <ColumnName> )",
    "example": "-- 统计非空且去重后的客户数\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"CustomerKey\", STRING, { { \"C1\" }, { \"C2\" }, { \"C1\" }, { BLANK () } } )\nEVALUATE\n    ROW ( \"客户数\", DISTINCTCOUNTNOBLANK ( Sales[CustomerKey] ) )",
    "docs": "https://dax.guide/distinctcountnoblank/",
    "examples": [
      {
        "code": "-- 统计非空且去重后的客户数\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"CustomerKey\", STRING, { { \"C1\" }, { \"C2\" }, { \"C1\" }, { BLANK () } } )\nEVALUATE\n    ROW ( \"客户数\", DISTINCTCOUNTNOBLANK ( Sales[CustomerKey] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PRODUCT",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "将列中所有数值相乘。",
    "params": "PRODUCT ( <ColumnName> )",
    "example": "-- 计算系数列的连乘结果\nDEFINE\n    TABLE Sales = DATATABLE ( \"Factor\", DOUBLE, { { 2 }, { 3 }, { 4 } } )\nEVALUATE\n    ROW ( \"乘积\", PRODUCT ( Sales[Factor] ) )",
    "docs": "https://dax.guide/product/",
    "examples": [
      {
        "code": "-- 计算系数列的连乘结果\nDEFINE\n    TABLE Sales = DATATABLE ( \"Factor\", DOUBLE, { { 2 }, { 3 }, { 4 } } )\nEVALUATE\n    ROW ( \"乘积\", PRODUCT ( Sales[Factor] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PRODUCTX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计算表达式后将所有结果相乘。",
    "params": "PRODUCTX ( <Table>, <Expression> )",
    "example": "-- 对各订单的系数逐行求连乘\nDEFINE\n    TABLE Sales = DATATABLE ( \"Factor\", DOUBLE, { { 2 }, { 3 }, { 4 } } )\nEVALUATE\n    ROW ( \"乘积\", PRODUCTX ( Sales, Sales[Factor] ) )",
    "docs": "https://dax.guide/productx/",
    "examples": [
      {
        "code": "-- 对各订单的系数逐行求连乘\nDEFINE\n    TABLE Sales = DATATABLE ( \"Factor\", DOUBLE, { { 2 }, { 3 }, { 4 } } )\nEVALUATE\n    ROW ( \"乘积\", PRODUCTX ( Sales, Sales[Factor] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "GEOMEAN",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回列中数值的几何平均数。",
    "params": "GEOMEAN ( <ColumnName> )",
    "example": "-- 计算增长系数列的几何平均数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Growth\", DOUBLE, { { 1.1 }, { 1.2 }, { 1.3 } } )\nEVALUATE\n    ROW ( \"几何均值\", GEOMEAN ( Sales[Growth] ) )",
    "docs": "https://dax.guide/geomean/",
    "examples": [
      {
        "code": "-- 计算增长系数列的几何平均数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Growth\", DOUBLE, { { 1.1 }, { 1.2 }, { 1.3 } } )\nEVALUATE\n    ROW ( \"几何均值\", GEOMEAN ( Sales[Growth] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "GEOMEANX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计算表达式后求几何平均数。",
    "params": "GEOMEANX ( <Table>, <Expression> )",
    "example": "-- 对各订单增长系数求几何均值\nDEFINE\n    TABLE Sales = DATATABLE ( \"Growth\", DOUBLE, { { 1.1 }, { 1.2 }, { 1.3 } } )\nEVALUATE\n    ROW ( \"几何均值\", GEOMEANX ( Sales, Sales[Growth] ) )",
    "docs": "https://dax.guide/geomeanx/",
    "examples": [
      {
        "code": "-- 对各订单增长系数求几何均值\nDEFINE\n    TABLE Sales = DATATABLE ( \"Growth\", DOUBLE, { { 1.1 }, { 1.2 }, { 1.3 } } )\nEVALUATE\n    ROW ( \"几何均值\", GEOMEANX ( Sales, Sales[Growth] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MEDIAN",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回列中数值的中位数。",
    "params": "MEDIAN ( <Column> )",
    "example": "-- 计算销售额的中位数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 900 } } )\nEVALUATE\n    ROW ( \"中位数\", MEDIAN ( Sales[Amount] ) )",
    "docs": "https://dax.guide/median/",
    "examples": [
      {
        "code": "-- 计算销售额的中位数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 900 } } )\nEVALUATE\n    ROW ( \"中位数\", MEDIAN ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MEDIANX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计算表达式后求中位数。",
    "params": "MEDIANX ( <Table>, <Expression> )",
    "example": "-- 计算各订单净额的中位数\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Amount\", INTEGER, \"Cost\", INTEGER,\n            { { 100, 60 }, { 200, 150 }, { 900, 500 } }\n        )\nEVALUATE\n    ROW ( \"中位数\", MEDIANX ( Sales, Sales[Amount] - Sales[Cost] ) )",
    "docs": "https://dax.guide/medianx/",
    "examples": [
      {
        "code": "-- 计算各订单净额的中位数\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Amount\", INTEGER, \"Cost\", INTEGER,\n            { { 100, 60 }, { 200, 150 }, { 900, 500 } }\n        )\nEVALUATE\n    ROW ( \"中位数\", MEDIANX ( Sales, Sales[Amount] - Sales[Cost] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PERCENTILE",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回列的指定百分位数（含插值）。",
    "params": "PERCENTILE(<column>, <k>)",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/percentile-function-dax"
  },
  {
    "name": "PERCENTILEX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计值后返回指定百分位数。",
    "params": "PERCENTILEX(<table>, <expression>, <k>)",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/percentilex-function-dax"
  },
  {
    "name": "PERCENTILE.EXC",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "用排他法返回列指定百分位数。",
    "params": "PERCENTILE.EXC ( <Column>, <K> )",
    "example": "-- 取销售额的 90% 分位数（排除端点法，至少需要 9 行数据）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Amount\", INTEGER,\n            { { 100 }, { 200 }, { 300 }, { 400 }, { 500 }, { 600 }, { 700 }, { 800 }, { 900 } }\n        )\nEVALUATE\n    ROW ( \"P90\", PERCENTILE.EXC ( Sales[Amount], 0.9 ) )",
    "docs": "https://dax.guide/percentile-exc/",
    "examples": [
      {
        "code": "-- 取销售额的 90% 分位数（排除端点法，至少需要 9 行数据）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Amount\", INTEGER,\n            { { 100 }, { 200 }, { 300 }, { 400 }, { 500 }, { 600 }, { 700 }, { 800 }, { 900 } }\n        )\nEVALUATE\n    ROW ( \"P90\", PERCENTILE.EXC ( Sales[Amount], 0.9 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PERCENTILEX.EXC",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计值后用排他法求百分位数。",
    "params": "PERCENTILEX.EXC ( <Table>, <Expression>, <K> )",
    "example": "-- 对每行净额求 50% 分位数（排除端点法）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Amount\", INTEGER, \"Cost\", INTEGER,\n            { { 100, 60 }, { 200, 150 }, { 900, 500 } }\n        )\nEVALUATE\n    ROW ( \"中位数\", PERCENTILEX.EXC ( Sales, Sales[Amount] - Sales[Cost], 0.5 ) )",
    "docs": "https://dax.guide/percentilex-exc/",
    "examples": [
      {
        "code": "-- 对每行净额求 50% 分位数（排除端点法）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Amount\", INTEGER, \"Cost\", INTEGER,\n            { { 100, 60 }, { 200, 150 }, { 900, 500 } }\n        )\nEVALUATE\n    ROW ( \"中位数\", PERCENTILEX.EXC ( Sales, Sales[Amount] - Sales[Cost], 0.5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "RANK.EQ",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回数值在列中的排名（并列同名次）。",
    "params": "RANK.EQ ( <Value>, <ColumnName> [, <Order>] )",
    "example": "-- 计算各产品销售额在所有产品中的排名（并列同名次）\nDEFINE\n    TABLE Product =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 300 }, { \"电脑\", 500 }, { \"耳机\", 300 } }\n        )\nEVALUATE\n    ADDCOLUMNS ( Product, \"排名\", RANK.EQ ( Product[Amount], Product[Amount] ) )",
    "docs": "https://dax.guide/rank-eq/",
    "examples": [
      {
        "code": "-- 计算各产品销售额在所有产品中的排名（并列同名次）\nDEFINE\n    TABLE Product =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 300 }, { \"电脑\", 500 }, { \"耳机\", 300 } }\n        )\nEVALUATE\n    ADDCOLUMNS ( Product, \"排名\", RANK.EQ ( Product[Amount], Product[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "RANKX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "按指定表达式对表的行进行排名。",
    "params": "RANKX ( <Table>, <Expression> [, <Value>] [, <Order>] [, <Ties>] )",
    "example": "-- 按销售额从高到低为产品排名\nDEFINE\n    TABLE Product =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 300 }, { \"电脑\", 500 }, { \"耳机\", 300 } }\n        )\n    MEASURE Product[销售额] = SUM ( Product[Amount] )\n    MEASURE Product[排名] = RANKX ( ALL ( Product[ProductName] ), [销售额] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Product[ProductName], \"销售额\", [销售额], \"排名\", [排名] )",
    "docs": "https://dax.guide/rankx/",
    "examples": [
      {
        "code": "-- 按销售额从高到低为产品排名\nDEFINE\n    TABLE Product =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 300 }, { \"电脑\", 500 }, { \"耳机\", 300 } }\n        )\n    MEASURE Product[销售额] = SUM ( Product[Amount] )\n    MEASURE Product[排名] = RANKX ( ALL ( Product[ProductName] ), [销售额] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Product[ProductName], \"销售额\", [销售额], \"排名\", [排名] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "STDEV.P",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回总体（含全部数据）的标准差。",
    "params": "STDEV.P ( <ColumnName> )",
    "example": "-- 计算销售额的总体标准差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"总体标准差\", STDEV.P ( Sales[Amount] ) )",
    "docs": "https://dax.guide/stdev-p/",
    "examples": [
      {
        "code": "-- 计算销售额的总体标准差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"总体标准差\", STDEV.P ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "STDEV.S",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回样本的标准差。",
    "params": "STDEV.S ( <ColumnName> )",
    "example": "-- 计算销售额的样本标准差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"样本标准差\", STDEV.S ( Sales[Amount] ) )",
    "docs": "https://dax.guide/stdev-s/",
    "examples": [
      {
        "code": "-- 计算销售额的样本标准差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"样本标准差\", STDEV.S ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "STDEVX.P",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计值后求总体标准差。",
    "params": "STDEVX.P ( <Table>, <Expression> )",
    "example": "-- 基于逐行表达式计算总体标准差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"总体标准差\", STDEVX.P ( Sales, Sales[Amount] ) )",
    "docs": "https://dax.guide/stdevx-p/",
    "examples": [
      {
        "code": "-- 基于逐行表达式计算总体标准差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"总体标准差\", STDEVX.P ( Sales, Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "STDEVX.S",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计值后求样本标准差。",
    "params": "STDEVX.S ( <Table>, <Expression> )",
    "example": "-- 基于逐行表达式计算样本标准差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"样本标准差\", STDEVX.S ( Sales, Sales[Amount] ) )",
    "docs": "https://dax.guide/stdevx-s/",
    "examples": [
      {
        "code": "-- 基于逐行表达式计算样本标准差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"样本标准差\", STDEVX.S ( Sales, Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "VAR.P",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回总体的方差。",
    "params": "VAR.P ( <ColumnName> )",
    "example": "-- 计算销售额的总体方差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"总体方差\", VAR.P ( Sales[Amount] ) )",
    "docs": "https://dax.guide/var-p/",
    "examples": [
      {
        "code": "-- 计算销售额的总体方差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"总体方差\", VAR.P ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "VAR.S",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回样本的方差。",
    "params": "VAR.S ( <ColumnName> )",
    "example": "-- 计算销售额的样本方差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"样本方差\", VAR.S ( Sales[Amount] ) )",
    "docs": "https://dax.guide/var-s/",
    "examples": [
      {
        "code": "-- 计算销售额的样本方差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"样本方差\", VAR.S ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "VARX.P",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计值后求总体方差。",
    "params": "VARX.P ( <Table>, <Expression> )",
    "example": "-- 基于逐行表达式计算总体方差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"总体方差\", VARX.P ( Sales, Sales[Amount] ) )",
    "docs": "https://dax.guide/varx-p/",
    "examples": [
      {
        "code": "-- 基于逐行表达式计算总体方差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"总体方差\", VARX.P ( Sales, Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "VARX.S",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计值后求样本方差。",
    "params": "VARX.S ( <Table>, <Expression> )",
    "example": "-- 基于逐行表达式计算样本方差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"样本方差\", VARX.S ( Sales, Sales[Amount] ) )",
    "docs": "https://dax.guide/varx-s/",
    "examples": [
      {
        "code": "-- 基于逐行表达式计算样本方差\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 }, { 400 }, { 500 } } )\nEVALUATE\n    ROW ( \"样本方差\", VARX.S ( Sales, Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DATE",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "由年、月、日三个数字合成日期。",
    "params": "DATE ( <Year>, <Month>, <Day> )",
    "example": "-- 由年、月、日构造一个日期值\nEVALUATE\n    ROW ( \"日期\", DATE ( 2024, 1, 15 ) )",
    "docs": "https://dax.guide/date/",
    "examples": [
      {
        "code": "-- 由年、月、日构造一个日期值\nEVALUATE\n    ROW ( \"日期\", DATE ( 2024, 1, 15 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DATEVALUE",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "把日期文本转换为日期值。",
    "params": "DATEVALUE ( <DateText> )",
    "example": "-- 将日期文本转换为日期值\nEVALUATE\n    ROW ( \"日期\", DATEVALUE ( \"2024-01-15\" ) )",
    "docs": "https://dax.guide/datevalue/",
    "examples": [
      {
        "code": "-- 将日期文本转换为日期值\nEVALUATE\n    ROW ( \"日期\", DATEVALUE ( \"2024-01-15\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TIME",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "由时、分、秒三个数字合成时间。",
    "params": "TIME ( <Hour>, <Minute>, <Second> )",
    "example": "-- 由时、分、秒构造一个时间值\nEVALUATE\n    ROW ( \"时间\", TIME ( 14, 30, 0 ) )",
    "docs": "https://dax.guide/time/",
    "examples": [
      {
        "code": "-- 由时、分、秒构造一个时间值\nEVALUATE\n    ROW ( \"时间\", TIME ( 14, 30, 0 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TIMEVALUE",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "把时间文本转换为时间值。",
    "params": "TIMEVALUE ( <TimeText> )",
    "example": "-- 将时间文本转换为时间值\nEVALUATE\n    ROW ( \"时间\", TIMEVALUE ( \"14:30:00\" ) )",
    "docs": "https://dax.guide/timevalue/",
    "examples": [
      {
        "code": "-- 将时间文本转换为时间值\nEVALUATE\n    ROW ( \"时间\", TIMEVALUE ( \"14:30:00\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TODAY",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回当前系统日期（不含时间）。",
    "params": "TODAY ( )",
    "example": "-- 返回当前系统日期\nEVALUATE\n    ROW ( \"今天\", TODAY () )",
    "docs": "https://dax.guide/today/",
    "examples": [
      {
        "code": "-- 返回当前系统日期\nEVALUATE\n    ROW ( \"今天\", TODAY () )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NOW",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回当前系统日期和时间。",
    "params": "NOW ( )",
    "example": "-- 返回当前日期与时间\nEVALUATE\n    ROW ( \"现在\", NOW () )",
    "docs": "https://dax.guide/now/",
    "examples": [
      {
        "code": "-- 返回当前日期与时间\nEVALUATE\n    ROW ( \"现在\", NOW () )",
        "tryit": null
      }
    ]
  },
  {
    "name": "UTCTODAY",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回当前 UTC 日期。",
    "params": "UTCTODAY ( )",
    "example": "-- 返回当前 UTC 日期\nEVALUATE\n    ROW ( \"UTC日期\", UTCTODAY () )",
    "docs": "https://dax.guide/utctoday/",
    "examples": [
      {
        "code": "-- 返回当前 UTC 日期\nEVALUATE\n    ROW ( \"UTC日期\", UTCTODAY () )",
        "tryit": null
      }
    ]
  },
  {
    "name": "UTCNOW",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回当前 UTC 日期和时间。",
    "params": "UTCNOW ( )",
    "example": "-- 返回当前 UTC 日期与时间\nEVALUATE\n    ROW ( \"UTC现在\", UTCNOW () )",
    "docs": "https://dax.guide/utcnow/",
    "examples": [
      {
        "code": "-- 返回当前 UTC 日期与时间\nEVALUATE\n    ROW ( \"UTC现在\", UTCNOW () )",
        "tryit": null
      }
    ]
  },
  {
    "name": "YEAR",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "从日期中提取年份数字。",
    "params": "YEAR ( <Date> )",
    "example": "-- 从给定日期中提取年份\nEVALUATE\n    ROW ( \"年份\", YEAR ( DATE ( 2024, 3, 1 ) ) )",
    "docs": "https://dax.guide/year/",
    "examples": [
      {
        "code": "-- 从给定日期中提取年份\nEVALUATE\n    ROW ( \"年份\", YEAR ( DATE ( 2024, 3, 1 ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MONTH",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "从日期中提取月份数字。",
    "params": "MONTH ( <Date> )",
    "example": "-- 从给定日期中提取月份\nEVALUATE\n    ROW ( \"月份\", MONTH ( DATE ( 2024, 3, 1 ) ) )",
    "docs": "https://dax.guide/month/",
    "examples": [
      {
        "code": "-- 从给定日期中提取月份\nEVALUATE\n    ROW ( \"月份\", MONTH ( DATE ( 2024, 3, 1 ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DAY",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "从日期中提取日数字。",
    "params": "DAY ( <Date> )",
    "example": "-- 从给定日期中提取日\nEVALUATE\n    ROW ( \"日\", DAY ( DATE ( 2024, 3, 1 ) ) )",
    "docs": "https://dax.guide/day/",
    "examples": [
      {
        "code": "-- 从给定日期中提取日\nEVALUATE\n    ROW ( \"日\", DAY ( DATE ( 2024, 3, 1 ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "HOUR",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "从时间中提取小时数。",
    "params": "HOUR ( <Datetime> )",
    "example": "-- 从给定时间中提取小时\nEVALUATE\n    ROW ( \"小时\", HOUR ( TIME ( 14, 30, 0 ) ) )",
    "docs": "https://dax.guide/hour/",
    "examples": [
      {
        "code": "-- 从给定时间中提取小时\nEVALUATE\n    ROW ( \"小时\", HOUR ( TIME ( 14, 30, 0 ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MINUTE",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "从时间中提取分钟数。",
    "params": "MINUTE ( <Datetime> )",
    "example": "-- 从给定时间中提取分钟\nEVALUATE\n    ROW ( \"分钟\", MINUTE ( TIME ( 14, 30, 0 ) ) )",
    "docs": "https://dax.guide/minute/",
    "examples": [
      {
        "code": "-- 从给定时间中提取分钟\nEVALUATE\n    ROW ( \"分钟\", MINUTE ( TIME ( 14, 30, 0 ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SECOND",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "从时间中提取秒数。",
    "params": "SECOND ( <Datetime> )",
    "example": "-- 从给定时间中提取秒\nEVALUATE\n    ROW ( \"秒\", SECOND ( TIME ( 14, 30, 0 ) ) )",
    "docs": "https://dax.guide/second/",
    "examples": [
      {
        "code": "-- 从给定时间中提取秒\nEVALUATE\n    ROW ( \"秒\", SECOND ( TIME ( 14, 30, 0 ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "WEEKDAY",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回日期对应星期几的数字。",
    "params": "WEEKDAY ( <Date> [, <ReturnType>] )",
    "example": "-- 返回星期几，1 表示周日\nEVALUATE\n    ROW ( \"星期\", WEEKDAY ( DATE ( 2024, 1, 15 ), 1 ) )",
    "docs": "https://dax.guide/weekday/",
    "examples": [
      {
        "code": "-- 返回星期几，1 表示周日\nEVALUATE\n    ROW ( \"星期\", WEEKDAY ( DATE ( 2024, 1, 15 ), 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "WEEKNUM",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回日期在一年中的周序号。",
    "params": "WEEKNUM ( <Date> [, <ReturnType>] )",
    "example": "-- 返回日期在年内的周序号\nEVALUATE\n    ROW ( \"周号\", WEEKNUM ( DATE ( 2024, 1, 15 ), 1 ) )",
    "docs": "https://dax.guide/weeknum/",
    "examples": [
      {
        "code": "-- 返回日期在年内的周序号\nEVALUATE\n    ROW ( \"周号\", WEEKNUM ( DATE ( 2024, 1, 15 ), 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "YEARFRAC",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "计算两个日期之间的天数占年的比例。",
    "params": "YEARFRAC ( <StartDate>, <EndDate> [, <Basis>] )",
    "example": "-- 计算两个日期之间天数占全年比例\nEVALUATE\n    ROW ( \"天数占比\", YEARFRAC ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ), 1 ) )",
    "docs": "https://dax.guide/yearfrac/",
    "examples": [
      {
        "code": "-- 计算两个日期之间天数占全年比例\nEVALUATE\n    ROW ( \"天数占比\", YEARFRAC ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ), 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "EDATE",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回指定月数之后的同天日期。",
    "params": "EDATE ( <StartDate>, <Months> )",
    "example": "-- 返回起始日期向后 3 个月的同一天\nEVALUATE\n    ROW ( \"日期\", EDATE ( DATE ( 2024, 1, 15 ), 3 ) )",
    "docs": "https://dax.guide/edate/",
    "examples": [
      {
        "code": "-- 返回起始日期向后 3 个月的同一天\nEVALUATE\n    ROW ( \"日期\", EDATE ( DATE ( 2024, 1, 15 ), 3 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "EOMONTH",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回指定月数之后那个月的最后一天。",
    "params": "EOMONTH ( <StartDate>, <Months> )",
    "example": "-- 返回向后 1 个月的月末日期\nEVALUATE\n    ROW ( \"月末\", EOMONTH ( DATE ( 2024, 1, 15 ), 1 ) )",
    "docs": "https://dax.guide/eomonth/",
    "examples": [
      {
        "code": "-- 返回向后 1 个月的月末日期\nEVALUATE\n    ROW ( \"月末\", EOMONTH ( DATE ( 2024, 1, 15 ), 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DAYS",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回两个日期之间相隔的天数。",
    "params": "DAYS(<end_date>, <start_date>)",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/days-function-dax"
  },
  {
    "name": "DATEDIFF",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "以指定时间单位返回两日期的差值。",
    "params": "DATEDIFF ( <Date1>, <Date2>, <Interval> )",
    "example": "-- 计算两个日期之间相差的月数\nEVALUATE\n    ROW ( \"月数差\", DATEDIFF ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ), MONTH ) )",
    "docs": "https://dax.guide/datediff/",
    "examples": [
      {
        "code": "-- 计算两个日期之间相差的月数\nEVALUATE\n    ROW ( \"月数差\", DATEDIFF ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ), MONTH ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DATESYTD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回从年初到当前筛选上下文的日期集合。",
    "params": "DATESYTD ( <Dates> [, <YearEndDate>] )",
    "example": "-- 返回本年度截至当前的日期集合，并据此累计销售额\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[YTD] = CALCULATE ( SUM ( Sales[Amount] ), DATESYTD ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"年初至今\", [YTD] )",
    "docs": "https://dax.guide/datesytd/",
    "examples": [
      {
        "code": "-- 返回本年度截至当前的日期集合，并据此累计销售额\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[YTD] = CALCULATE ( SUM ( Sales[Amount] ), DATESYTD ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"年初至今\", [YTD] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DATESQTD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回从本季度初到当前的日期集合。",
    "params": "DATESQTD ( <Dates> )",
    "example": "-- 返回本季度截至当前的日期集合，并据此累计销售额\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[QTD] = CALCULATE ( SUM ( Sales[Amount] ), DATESQTD ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"季初至今\", [QTD] )",
    "docs": "https://dax.guide/datesqtd/",
    "examples": [
      {
        "code": "-- 返回本季度截至当前的日期集合，并据此累计销售额\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[QTD] = CALCULATE ( SUM ( Sales[Amount] ), DATESQTD ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"季初至今\", [QTD] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DATESMTD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回从本月起到当前的日期集合。",
    "params": "DATESMTD ( <Dates> )",
    "example": "-- 返回本月截至当前的日期集合，并据此累计销售额\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[MTD] = CALCULATE ( SUM ( Sales[Amount] ), DATESMTD ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"月初至今\", [MTD] )",
    "docs": "https://dax.guide/datesmtd/",
    "examples": [
      {
        "code": "-- 返回本月截至当前的日期集合，并据此累计销售额\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[MTD] = CALCULATE ( SUM ( Sales[Amount] ), DATESMTD ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"月初至今\", [MTD] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TOTALYTD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算从年初到当前上下文的累计值。",
    "params": "TOTALYTD ( <Expression>, <Dates> [, <Filter>] [, <YearEndDate>] )",
    "example": "-- 计算年初至今的销售额累计\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[YTD] = TOTALYTD ( SUM ( Sales[Amount] ), Sales[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"年初至今\", [YTD] )",
    "docs": "https://dax.guide/totalytd/",
    "examples": [
      {
        "code": "-- 计算年初至今的销售额累计\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[YTD] = TOTALYTD ( SUM ( Sales[Amount] ), Sales[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"年初至今\", [YTD] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TOTALQTD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算从本季度初到当前的累计值。",
    "params": "TOTALQTD ( <Expression>, <Dates> [, <Filter>] )",
    "example": "-- 计算本季度至今的销售额累计\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[QTD] = TOTALQTD ( SUM ( Sales[Amount] ), Sales[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"季初至今\", [QTD] )",
    "docs": "https://dax.guide/totalqtd/",
    "examples": [
      {
        "code": "-- 计算本季度至今的销售额累计\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[QTD] = TOTALQTD ( SUM ( Sales[Amount] ), Sales[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"季初至今\", [QTD] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TOTALMTD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算从本月起到当前的累计值。",
    "params": "TOTALMTD ( <Expression>, <Dates> [, <Filter>] )",
    "example": "-- 计算本月至今的销售额累计\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[MTD] = TOTALMTD ( SUM ( Sales[Amount] ), Sales[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"月初至今\", [MTD] )",
    "docs": "https://dax.guide/totalmtd/",
    "examples": [
      {
        "code": "-- 计算本月至今的销售额累计\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[MTD] = TOTALMTD ( SUM ( Sales[Amount] ), Sales[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"月初至今\", [MTD] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SAMEPERIODLASTYEAR",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回上一年度同期的日期集合。",
    "params": "SAMEPERIODLASTYEAR ( <Dates> )",
    "example": "-- 计算去年同期的销售额\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[去年同期] =\n        CALCULATE ( SUM ( Sales[Amount] ), SAMEPERIODLASTYEAR ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS (\n        Sales[Year],\n        \"本期\", SUM ( Sales[Amount] ),\n        \"去年同期\", [去年同期]\n    )",
    "docs": "https://dax.guide/sameperiodlastyear/",
    "examples": [
      {
        "code": "-- 计算去年同期的销售额\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[去年同期] =\n        CALCULATE ( SUM ( Sales[Amount] ), SAMEPERIODLASTYEAR ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS (\n        Sales[Year],\n        \"本期\", SUM ( Sales[Amount] ),\n        \"去年同期\", [去年同期]\n    )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PARALLELPERIOD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回相对当前期平移若干周期的日期集合。",
    "params": "PARALLELPERIOD ( <Dates>, <NumberOfIntervals>, <Interval> )",
    "example": "-- 获取上一年同期的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[上年] =\n        CALCULATE ( SUM ( Sales[Amount] ), PARALLELPERIOD ( Sales[Date], -1, YEAR ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Year], \"本期\", SUM ( Sales[Amount] ), \"上一年\", [上年] )",
    "docs": "https://dax.guide/parallelperiod/",
    "examples": [
      {
        "code": "-- 获取上一年同期的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[上年] =\n        CALCULATE ( SUM ( Sales[Amount] ), PARALLELPERIOD ( Sales[Date], -1, YEAR ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Year], \"本期\", SUM ( Sales[Amount] ), \"上一年\", [上年] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DATEADD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "把日期集合按指定单位平移若干周期。",
    "params": "DATEADD ( <Dates>, <NumberOfIntervals>, <Interval> [, <Extension>] [, <Truncation>] )",
    "example": "-- 把日期整体前移 1 个月后再求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[上月] = CALCULATE ( SUM ( Sales[Amount] ), DATEADD ( Sales[Date], -1, MONTH ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"上月金额\", [上月] )",
    "docs": "https://dax.guide/dateadd/",
    "examples": [
      {
        "code": "-- 把日期整体前移 1 个月后再求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[上月] = CALCULATE ( SUM ( Sales[Amount] ), DATEADD ( Sales[Date], -1, MONTH ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"上月金额\", [上月] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DATESINPERIOD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "从起始日期起按单位延伸指定长度的日期集合。",
    "params": "DATESINPERIOD ( <Dates>, <StartDate>, <NumberOfIntervals>, <Interval> [, <EndBehavior>] )",
    "example": "-- 取截至 2024-01-30 往前连续 30 天的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\nEVALUATE\n    ROW (\n        \"近30天合计\",\n            CALCULATE (\n                SUM ( Sales[Amount] ),\n                DATESINPERIOD ( Sales[Date], DATE ( 2024, 1, 30 ), -30, DAY )\n            )\n    )",
    "docs": "https://dax.guide/datesinperiod/",
    "examples": [
      {
        "code": "-- 取截至 2024-01-30 往前连续 30 天的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\nEVALUATE\n    ROW (\n        \"近30天合计\",\n            CALCULATE (\n                SUM ( Sales[Amount] ),\n                DATESINPERIOD ( Sales[Date], DATE ( 2024, 1, 30 ), -30, DAY )\n            )\n    )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DATESBETWEEN",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回两个日期之间的日期集合。",
    "params": "DATESBETWEEN ( <Dates>, <StartDate>, <EndDate> )",
    "example": "-- 取 2024 年 1 月内的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\nEVALUATE\n    ROW (\n        \"一月合计\",\n            CALCULATE (\n                SUM ( Sales[Amount] ),\n                DATESBETWEEN ( Sales[Date], DATE ( 2024, 1, 1 ), DATE ( 2024, 1, 31 ) )\n            )\n    )",
    "docs": "https://dax.guide/datesbetween/",
    "examples": [
      {
        "code": "-- 取 2024 年 1 月内的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\nEVALUATE\n    ROW (\n        \"一月合计\",\n            CALCULATE (\n                SUM ( Sales[Amount] ),\n                DATESBETWEEN ( Sales[Date], DATE ( 2024, 1, 1 ), DATE ( 2024, 1, 31 ) )\n            )\n    )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FIRSTDATE",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回日期列中最早的日期。",
    "params": "FIRSTDATE ( <Dates> )",
    "example": "-- 返回销售表中最早的订单日期\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"OrderDate\", DATETIME,\n            { { \"2024-01-05\" }, { \"2024-03-08\" }, { \"2024-02-11\" } }\n        )\nEVALUATE\n    ROW ( \"首日\", FIRSTDATE ( Sales[OrderDate] ) )",
    "docs": "https://dax.guide/firstdate/",
    "examples": [
      {
        "code": "-- 返回销售表中最早的订单日期\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"OrderDate\", DATETIME,\n            { { \"2024-01-05\" }, { \"2024-03-08\" }, { \"2024-02-11\" } }\n        )\nEVALUATE\n    ROW ( \"首日\", FIRSTDATE ( Sales[OrderDate] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LASTDATE",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回日期列中最晚的日期。",
    "params": "LASTDATE ( <Dates> )",
    "example": "-- 返回销售表中最晚的订单日期\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"OrderDate\", DATETIME,\n            { { \"2024-01-05\" }, { \"2024-03-08\" }, { \"2024-02-11\" } }\n        )\nEVALUATE\n    ROW ( \"末日\", LASTDATE ( Sales[OrderDate] ) )",
    "docs": "https://dax.guide/lastdate/",
    "examples": [
      {
        "code": "-- 返回销售表中最晚的订单日期\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"OrderDate\", DATETIME,\n            { { \"2024-01-05\" }, { \"2024-03-08\" }, { \"2024-02-11\" } }\n        )\nEVALUATE\n    ROW ( \"末日\", LASTDATE ( Sales[OrderDate] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FIRSTNONBLANK",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回按序第一个对应非空表达式的日期。",
    "params": "FIRSTNONBLANK ( <ColumnName>, <Expression> )",
    "example": "-- 返回按日期排序后首个有销售额的日期\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Date\", DATETIME, \"Amount\", INTEGER,\n            {\n                { \"2024-01-01\", BLANK () },\n                { \"2024-01-02\", 100 },\n                { \"2024-01-03\", 200 },\n                { \"2024-01-04\", BLANK () }\n            }\n        )\nEVALUATE\n    FIRSTNONBLANK ( Sales[Date], SUM ( Sales[Amount] ) )",
    "docs": "https://dax.guide/firstnonblank/",
    "examples": [
      {
        "code": "-- 返回按日期排序后首个有销售额的日期\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Date\", DATETIME, \"Amount\", INTEGER,\n            {\n                { \"2024-01-01\", BLANK () },\n                { \"2024-01-02\", 100 },\n                { \"2024-01-03\", 200 },\n                { \"2024-01-04\", BLANK () }\n            }\n        )\nEVALUATE\n    FIRSTNONBLANK ( Sales[Date], SUM ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LASTNONBLANK",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回按序最后一个对应非空表达式的日期。",
    "params": "LASTNONBLANK ( <ColumnName>, <Expression> )",
    "example": "-- 返回按日期排序后最后一个有销售额的日期\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Date\", DATETIME, \"Amount\", INTEGER,\n            {\n                { \"2024-01-01\", BLANK () },\n                { \"2024-01-02\", 100 },\n                { \"2024-01-03\", 200 },\n                { \"2024-01-04\", BLANK () }\n            }\n        )\nEVALUATE\n    LASTNONBLANK ( Sales[Date], SUM ( Sales[Amount] ) )",
    "docs": "https://dax.guide/lastnonblank/",
    "examples": [
      {
        "code": "-- 返回按日期排序后最后一个有销售额的日期\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Date\", DATETIME, \"Amount\", INTEGER,\n            {\n                { \"2024-01-01\", BLANK () },\n                { \"2024-01-02\", 100 },\n                { \"2024-01-03\", 200 },\n                { \"2024-01-04\", BLANK () }\n            }\n        )\nEVALUATE\n    LASTNONBLANK ( Sales[Date], SUM ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NEXTDAY",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回当前日期集合中各日期的次日集合。",
    "params": "NEXTDAY ( <Dates> )",
    "example": "-- 返回当前日期的下一天集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 1, 5 ) ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[次日] = CALCULATE ( SUM ( Sales[Amount] ), NEXTDAY ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Date], \"次日金额\", [次日] )",
    "docs": "https://dax.guide/nextday/",
    "examples": [
      {
        "code": "-- 返回当前日期的下一天集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 1, 5 ) ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[次日] = CALCULATE ( SUM ( Sales[Amount] ), NEXTDAY ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Date], \"次日金额\", [次日] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NEXTMONTH",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回下一月份对应的日期集合。",
    "params": "NEXTMONTH ( <Dates> )",
    "example": "-- 返回下个月的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[下月] = CALCULATE ( SUM ( Sales[Amount] ), NEXTMONTH ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"下月金额\", [下月] )",
    "docs": "https://dax.guide/nextmonth/",
    "examples": [
      {
        "code": "-- 返回下个月的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[下月] = CALCULATE ( SUM ( Sales[Amount] ), NEXTMONTH ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"下月金额\", [下月] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NEXTQUARTER",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回下一季度对应的日期集合。",
    "params": "NEXTQUARTER ( <Dates> )",
    "example": "-- 返回下个季度的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Quarter\", \"Q\" & QUARTER ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[下季] = CALCULATE ( SUM ( Sales[Amount] ), NEXTQUARTER ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Quarter], \"下季金额\", [下季] )",
    "docs": "https://dax.guide/nextquarter/",
    "examples": [
      {
        "code": "-- 返回下个季度的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Quarter\", \"Q\" & QUARTER ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[下季] = CALCULATE ( SUM ( Sales[Amount] ), NEXTQUARTER ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Quarter], \"下季金额\", [下季] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NEXTYEAR",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回下一年度对应的日期集合。",
    "params": "NEXTYEAR ( <Dates> [, <YearEndDate>] )",
    "example": "-- 返回下一年的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[明年] = CALCULATE ( SUM ( Sales[Amount] ), NEXTYEAR ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Year], \"下一年金额\", [明年] )",
    "docs": "https://dax.guide/nextyear/",
    "examples": [
      {
        "code": "-- 返回下一年的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[明年] = CALCULATE ( SUM ( Sales[Amount] ), NEXTYEAR ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Year], \"下一年金额\", [明年] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PREVIOUSDAY",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回当前日期集合中各日期的前一日集合。",
    "params": "PREVIOUSDAY ( <Dates> )",
    "example": "-- 返回前一天的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 1, 5 ) ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[前日] = CALCULATE ( SUM ( Sales[Amount] ), PREVIOUSDAY ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Date], \"前一日金额\", [前日] )",
    "docs": "https://dax.guide/previousday/",
    "examples": [
      {
        "code": "-- 返回前一天的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 1, 5 ) ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[前日] = CALCULATE ( SUM ( Sales[Amount] ), PREVIOUSDAY ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Date], \"前一日金额\", [前日] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PREVIOUSMONTH",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回上一月份对应的日期集合。",
    "params": "PREVIOUSMONTH ( <Dates> )",
    "example": "-- 返回上个月的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[上月] = CALCULATE ( SUM ( Sales[Amount] ), PREVIOUSMONTH ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"上月金额\", [上月] )",
    "docs": "https://dax.guide/previousmonth/",
    "examples": [
      {
        "code": "-- 返回上个月的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 6, 30 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[上月] = CALCULATE ( SUM ( Sales[Amount] ), PREVIOUSMONTH ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Month], \"上月金额\", [上月] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PREVIOUSQUARTER",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回上一季度对应的日期集合。",
    "params": "PREVIOUSQUARTER ( <Dates> )",
    "example": "-- 返回上个季度的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Quarter\", \"Q\" & QUARTER ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[上季] = CALCULATE ( SUM ( Sales[Amount] ), PREVIOUSQUARTER ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Quarter], \"上季金额\", [上季] )",
    "docs": "https://dax.guide/previousquarter/",
    "examples": [
      {
        "code": "-- 返回上个季度的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Quarter\", \"Q\" & QUARTER ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[上季] = CALCULATE ( SUM ( Sales[Amount] ), PREVIOUSQUARTER ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Quarter], \"上季金额\", [上季] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PREVIOUSYEAR",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回上一年度对应的日期集合。",
    "params": "PREVIOUSYEAR ( <Dates> [, <YearEndDate>] )",
    "example": "-- 返回上一年的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[上年] = CALCULATE ( SUM ( Sales[Amount] ), PREVIOUSYEAR ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Year], \"上一年金额\", [上年] )",
    "docs": "https://dax.guide/previousyear/",
    "examples": [
      {
        "code": "-- 返回上一年的日期集合并求和\nDEFINE\n    TABLE Sales =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"Amount\", DAY ( [Date] )\n        )\n    MEASURE Sales[上年] = CALCULATE ( SUM ( Sales[Amount] ), PREVIOUSYEAR ( Sales[Date] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Year], \"上一年金额\", [上年] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CLOSINGBALANCEMONTH",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算月末时点的期末余额。",
    "params": "CLOSINGBALANCEMONTH ( <Expression>, <Dates> [, <Filter>] )",
    "example": "-- 计算每个月最后一天的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 3, 31 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[月末库存] = CLOSINGBALANCEMONTH ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Month], \"月末库存\", [月末库存] )",
    "docs": "https://dax.guide/closingbalancemonth/",
    "examples": [
      {
        "code": "-- 计算每个月最后一天的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 3, 31 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[月末库存] = CLOSINGBALANCEMONTH ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Month], \"月末库存\", [月末库存] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CLOSINGBALANCEQUARTER",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算季度末时点的期末余额。",
    "params": "CLOSINGBALANCEQUARTER ( <Expression>, <Dates> [, <Filter>] )",
    "example": "-- 计算每个季度最后一天的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Quarter\", \"Q\" & QUARTER ( [Date] ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[季末库存] = CLOSINGBALANCEQUARTER ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Quarter], \"季末库存\", [季末库存] )",
    "docs": "https://dax.guide/closingbalancequarter/",
    "examples": [
      {
        "code": "-- 计算每个季度最后一天的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Quarter\", \"Q\" & QUARTER ( [Date] ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[季末库存] = CLOSINGBALANCEQUARTER ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Quarter], \"季末库存\", [季末库存] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CLOSINGBALANCEYEAR",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算年末时点的期末余额。",
    "params": "CLOSINGBALANCEYEAR ( <Expression>, <Dates> [, <Filter>] [, <YearEndDate>] )",
    "example": "-- 计算每年最后一天的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[年末库存] = CLOSINGBALANCEYEAR ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Year], \"年末库存\", [年末库存] )",
    "docs": "https://dax.guide/closingbalanceyear/",
    "examples": [
      {
        "code": "-- 计算每年最后一天的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[年末库存] = CLOSINGBALANCEYEAR ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Year], \"年末库存\", [年末库存] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "OPENINGBALANCEMONTH",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算月初时点的期初余额。",
    "params": "OPENINGBALANCEMONTH ( <Expression>, <Dates> [, <Filter>] )",
    "example": "-- 计算每个月初（上月最后一天）的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 3, 31 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[月初库存] = OPENINGBALANCEMONTH ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Month], \"月初库存\", [月初库存] )",
    "docs": "https://dax.guide/openingbalancemonth/",
    "examples": [
      {
        "code": "-- 计算每个月初（上月最后一天）的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 3, 31 ) ),\n            \"Month\", FORMAT ( [Date], \"YYYY-MM\" ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[月初库存] = OPENINGBALANCEMONTH ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Month], \"月初库存\", [月初库存] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "OPENINGBALANCEQUARTER",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算季度初时点的期初余额。",
    "params": "OPENINGBALANCEQUARTER ( <Expression>, <Dates> [, <Filter>] )",
    "example": "-- 计算每个季度初的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Quarter\", \"Q\" & QUARTER ( [Date] ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[季初库存] = OPENINGBALANCEQUARTER ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Quarter], \"季初库存\", [季初库存] )",
    "docs": "https://dax.guide/openingbalancequarter/",
    "examples": [
      {
        "code": "-- 计算每个季度初的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Quarter\", \"Q\" & QUARTER ( [Date] ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[季初库存] = OPENINGBALANCEQUARTER ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Quarter], \"季初库存\", [季初库存] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "OPENINGBALANCEYEAR",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算年初时点的期初余额。",
    "params": "OPENINGBALANCEYEAR ( <Expression>, <Dates> [, <Filter>] [, <YearEndDate>] )",
    "example": "-- 计算每年年初的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[年初库存] = OPENINGBALANCEYEAR ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Year], \"年初库存\", [年初库存] )",
    "docs": "https://dax.guide/openingbalanceyear/",
    "examples": [
      {
        "code": "-- 计算每年年初的库存余额\nDEFINE\n    TABLE Stock =\n        ADDCOLUMNS (\n            CALENDAR ( DATE ( 2023, 1, 1 ), DATE ( 2024, 12, 31 ) ),\n            \"Year\", YEAR ( [Date] ),\n            \"OnHand\", DAY ( [Date] )\n        )\n    MEASURE Stock[年初库存] = OPENINGBALANCEYEAR ( SUM ( Stock[OnHand] ), Stock[Date] )\nEVALUATE\n    SUMMARIZECOLUMNS ( Stock[Year], \"年初库存\", [年初库存] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ENDOFMONTH",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回当前日期所在月份的最后一天。",
    "params": "ENDOFMONTH ( <Dates> )",
    "example": "-- 返回当前日期范围所在月的最后一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 2, 1 ), DATE ( 2024, 2, 29 ) )\nEVALUATE\n    ROW ( \"月末\", ENDOFMONTH ( 'Date'[Date] ) )",
    "docs": "https://dax.guide/endofmonth/",
    "examples": [
      {
        "code": "-- 返回当前日期范围所在月的最后一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 2, 1 ), DATE ( 2024, 2, 29 ) )\nEVALUATE\n    ROW ( \"月末\", ENDOFMONTH ( 'Date'[Date] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ENDOFQUARTER",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回当前日期所在季度的最后一天。",
    "params": "ENDOFQUARTER ( <Dates> )",
    "example": "-- 返回当前日期范围所在季度的最后一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 4, 1 ), DATE ( 2024, 6, 30 ) )\nEVALUATE\n    ROW ( \"季末\", ENDOFQUARTER ( 'Date'[Date] ) )",
    "docs": "https://dax.guide/endofquarter/",
    "examples": [
      {
        "code": "-- 返回当前日期范围所在季度的最后一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 4, 1 ), DATE ( 2024, 6, 30 ) )\nEVALUATE\n    ROW ( \"季末\", ENDOFQUARTER ( 'Date'[Date] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ENDOFYEAR",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回当前日期所在年份的最后一天。",
    "params": "ENDOFYEAR ( <Dates> [, <YearEndDate>] )",
    "example": "-- 返回当前日期范围所在年的最后一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) )\nEVALUATE\n    ROW ( \"年末\", ENDOFYEAR ( 'Date'[Date] ) )",
    "docs": "https://dax.guide/endofyear/",
    "examples": [
      {
        "code": "-- 返回当前日期范围所在年的最后一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) )\nEVALUATE\n    ROW ( \"年末\", ENDOFYEAR ( 'Date'[Date] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "STARTOFMONTH",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回当前日期所在月份的第一天。",
    "params": "STARTOFMONTH ( <Dates> )",
    "example": "-- 返回当前日期范围所在月的第一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 2, 1 ), DATE ( 2024, 2, 29 ) )\nEVALUATE\n    ROW ( \"月初\", STARTOFMONTH ( 'Date'[Date] ) )",
    "docs": "https://dax.guide/startofmonth/",
    "examples": [
      {
        "code": "-- 返回当前日期范围所在月的第一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 2, 1 ), DATE ( 2024, 2, 29 ) )\nEVALUATE\n    ROW ( \"月初\", STARTOFMONTH ( 'Date'[Date] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "STARTOFQUARTER",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回当前日期所在季度的第一天。",
    "params": "STARTOFQUARTER ( <Dates> )",
    "example": "-- 返回当前日期范围所在季度的第一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 4, 1 ), DATE ( 2024, 6, 30 ) )\nEVALUATE\n    ROW ( \"季初\", STARTOFQUARTER ( 'Date'[Date] ) )",
    "docs": "https://dax.guide/startofquarter/",
    "examples": [
      {
        "code": "-- 返回当前日期范围所在季度的第一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 4, 1 ), DATE ( 2024, 6, 30 ) )\nEVALUATE\n    ROW ( \"季初\", STARTOFQUARTER ( 'Date'[Date] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "STARTOFYEAR",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回当前日期所在年份的第一天。",
    "params": "STARTOFYEAR ( <Dates> [, <YearEndDate>] )",
    "example": "-- 返回当前日期范围所在年的第一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) )\nEVALUATE\n    ROW ( \"年初\", STARTOFYEAR ( 'Date'[Date] ) )",
    "docs": "https://dax.guide/startofyear/",
    "examples": [
      {
        "code": "-- 返回当前日期范围所在年的第一天\nDEFINE\n    TABLE 'Date' = CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) )\nEVALUATE\n    ROW ( \"年初\", STARTOFYEAR ( 'Date'[Date] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TIMEINTELLIGENCE",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "时间智能函数的分类标记，用于期间比较与累计计算。",
    "params": "TIMEINTELLIGENCE(<expression>)",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/timeintelligence-function-dax"
  },
  {
    "name": "CALCULATE",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "在修改后的筛选上下文里计算表达式。",
    "params": "CALCULATE ( <Expression> [, <Filter> [, <Filter> [, … ] ] ] )",
    "example": "-- 在「红色产品」的筛选上下文中计算销售额\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\nEVALUATE\n    ROW ( \"红色产品销售额\", CALCULATE ( SUM ( Sales[Amount] ), Sales[Color] = \"红\" ) )",
    "docs": "https://dax.guide/calculate/",
    "examples": [
      {
        "code": "-- 在「红色产品」的筛选上下文中计算销售额\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\nEVALUATE\n    ROW ( \"红色产品销售额\", CALCULATE ( SUM ( Sales[Amount] ), Sales[Color] = \"红\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CALCULATETABLE",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "在修改后的筛选上下文里返回一张表。",
    "params": "CALCULATETABLE ( <Table> [, <Filter> [, <Filter> [, … ] ] ] )",
    "example": "-- 返回红色产品的销售明细表\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\nEVALUATE\n    CALCULATETABLE ( Sales, Sales[Color] = \"红\" )",
    "docs": "https://dax.guide/calculatetable/",
    "examples": [
      {
        "code": "-- 返回红色产品的销售明细表\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\nEVALUATE\n    CALCULATETABLE ( Sales, Sales[Color] = \"红\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FILTER",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "按条件逐行筛选并返回满足条件的表。",
    "params": "FILTER ( <Table>, <FilterExpression> )",
    "example": "-- 筛选出金额大于 150 的销售行\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\nEVALUATE\n    FILTER ( Sales, Sales[Amount] > 150 )",
    "docs": "https://dax.guide/filter/",
    "examples": [
      {
        "code": "-- 筛选出金额大于 150 的销售行\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\nEVALUATE\n    FILTER ( Sales, Sales[Amount] > 150 )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ALL",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "清除指定列或表的筛选以返回全部数据。",
    "params": "ALL ( [<TableNameOrColumnName>] [, <ColumnName> [, <ColumnName> [, … ] ] ] )",
    "example": "-- 忽略所有筛选，计算各品类占总销售额的比例\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\n    MEASURE Sales[占比] =\n        DIVIDE ( SUM ( Sales[Amount] ), CALCULATE ( SUM ( Sales[Amount] ), ALL ( Sales ) ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Category], \"占比\", [占比] )",
    "docs": "https://dax.guide/all/",
    "examples": [
      {
        "code": "-- 忽略所有筛选，计算各品类占总销售额的比例\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\n    MEASURE Sales[占比] =\n        DIVIDE ( SUM ( Sales[Amount] ), CALCULATE ( SUM ( Sales[Amount] ), ALL ( Sales ) ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Category], \"占比\", [占比] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ALLEXCEPT",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "清除除指定列外所有列的筛选。",
    "params": "ALLEXCEPT ( <TableName>, <ColumnName> [, <ColumnName> [, … ] ] )",
    "example": "-- 仅保留品类筛选，清除同一张表上的其他筛选（如颜色）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\n    MEASURE Sales[品类合计] =\n        CALCULATE ( SUM ( Sales[Amount] ), ALLEXCEPT ( Sales, Sales[Category] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Category], Sales[Color], \"品类合计\", [品类合计] )",
    "docs": "https://dax.guide/allexcept/",
    "examples": [
      {
        "code": "-- 仅保留品类筛选，清除同一张表上的其他筛选（如颜色）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\n    MEASURE Sales[品类合计] =\n        CALCULATE ( SUM ( Sales[Amount] ), ALLEXCEPT ( Sales, Sales[Category] ) )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Category], Sales[Color], \"品类合计\", [品类合计] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ALLNOBLANKROW",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "类似 ALL 但保留父项的总计空白行。",
    "params": "ALLNOBLANKROW ( <TableNameOrColumnName> [, <ColumnName> [, <ColumnName> [, … ] ] ] )",
    "example": "-- 返回产品名列表并排除空白行\nDEFINE\n    TABLE Product =\n        DATATABLE ( \"ProductName\", STRING, { { \"手机\" }, { \"电脑\" }, { \"耳机\" } } )\nEVALUATE\n    ALLNOBLANKROW ( Product[ProductName] )",
    "docs": "https://dax.guide/allnoblankrow/",
    "examples": [
      {
        "code": "-- 返回产品名列表并排除空白行\nDEFINE\n    TABLE Product =\n        DATATABLE ( \"ProductName\", STRING, { { \"手机\" }, { \"电脑\" }, { \"耳机\" } } )\nEVALUATE\n    ALLNOBLANKROW ( Product[ProductName] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ALLSELECTED",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "在保留用户可视化选择的前提下清除其他筛选。",
    "params": "ALLSELECTED ( [<TableNameOrColumnName>] [, <ColumnName> [, <ColumnName> [, … ] ] ] )",
    "example": "-- 在用户所选范围内计算各品类占比\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\n    MEASURE Sales[占比] =\n        DIVIDE (\n            SUM ( Sales[Amount] ),\n            CALCULATE ( SUM ( Sales[Amount] ), ALLSELECTED ( Sales ) )\n        )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Category], \"占比\", [占比] )",
    "docs": "https://dax.guide/allselected/",
    "examples": [
      {
        "code": "-- 在用户所选范围内计算各品类占比\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\n    MEASURE Sales[占比] =\n        DIVIDE (\n            SUM ( Sales[Amount] ),\n            CALCULATE ( SUM ( Sales[Amount] ), ALLSELECTED ( Sales ) )\n        )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Category], \"占比\", [占比] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DISTINCT",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "返回列中去重后的单列表。",
    "params": "DISTINCT ( <ColumnNameOrTableExpr> )",
    "example": "-- 返回去重后的产品类别列表\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\nEVALUATE\n    DISTINCT ( Sales[Category] )",
    "docs": "https://dax.guide/distinct/",
    "examples": [
      {
        "code": "-- 返回去重后的产品类别列表\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Color\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", \"红\", 100 }, { \"数码\", \"蓝\", 200 }, { \"家电\", \"红\", 300 } }\n        )\nEVALUATE\n    DISTINCT ( Sales[Category] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "VALUES",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "返回列中出现过的值（含总计空白行）。",
    "params": "VALUES ( <TableNameOrColumnName> )",
    "example": "-- 返回当前筛选上下文中出现过的产品名称\nDEFINE\n    TABLE Product =\n        DATATABLE ( \"ProductName\", STRING, { { \"手机\" }, { \"电脑\" }, { \"手机\" } } )\nEVALUATE\n    VALUES ( Product[ProductName] )",
    "docs": "https://dax.guide/values/",
    "examples": [
      {
        "code": "-- 返回当前筛选上下文中出现过的产品名称\nDEFINE\n    TABLE Product =\n        DATATABLE ( \"ProductName\", STRING, { { \"手机\" }, { \"电脑\" }, { \"手机\" } } )\nEVALUATE\n    VALUES ( Product[ProductName] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "RELATED",
    "category": "Filter",
    "group": "关系函数",
    "isNew": false,
    "description": "沿一对多关系从关联表取回单值。",
    "params": "RELATED ( <ColumnName> )",
    "example": "-- 在计算列中通过关系引用产品类别\n-- 例：Sales[产品类别] = RELATED ( Product[Category] )\nEVALUATE\n    ROW ( \"提示\", \"RELATED 需在计算列或含行上下文的表达式中使用\" )",
    "docs": "https://dax.guide/related/",
    "examples": [
      {
        "code": "-- 在计算列中通过关系引用产品类别\n-- 例：Sales[产品类别] = RELATED ( Product[Category] )\nEVALUATE\n    ROW ( \"提示\", \"RELATED 需在计算列或含行上下文的表达式中使用\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "RELATEDTABLE",
    "category": "Filter",
    "group": "关系函数",
    "isNew": false,
    "description": "沿关系返回关联表中匹配的行集合。",
    "params": "RELATEDTABLE ( <Table> )",
    "example": "-- 统计每个产品对应的销售行数（RELATEDTABLE 借助上下文转换取出明细行）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Product\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"手机\", 200 }, { \"电脑\", 300 } }\n        )\nEVALUATE\n    ADDCOLUMNS ( VALUES ( Sales[Product] ), \"销售行数\", COUNTROWS ( RELATEDTABLE ( Sales ) ) )",
    "docs": "https://dax.guide/relatedtable/",
    "examples": [
      {
        "code": "-- 统计每个产品对应的销售行数（RELATEDTABLE 借助上下文转换取出明细行）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Product\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"手机\", 200 }, { \"电脑\", 300 } }\n        )\nEVALUATE\n    ADDCOLUMNS ( VALUES ( Sales[Product] ), \"销售行数\", COUNTROWS ( RELATEDTABLE ( Sales ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "USERELATIONSHIP",
    "category": "Filter",
    "group": "关系函数",
    "isNew": false,
    "description": "在计算中临时启用非活动关系。",
    "params": "USERELATIONSHIP ( <ColumnName1>, <ColumnName2> )",
    "example": "-- 启用未激活的“发货日期”关系后，按发货日期汇总销售额（需模型中已存在该关系）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"OrderDate\", DATETIME, \"ShipDate\", DATETIME, \"Amount\", INTEGER,\n            { { \"2024-01-05\", \"2024-01-08\", 100 }, { \"2024-02-10\", \"2024-02-12\", 200 } }\n        )\n    TABLE 'Date' = DATATABLE ( \"Date\", DATETIME, { { \"2024-01-08\" }, { \"2024-02-12\" } } )\n    MEASURE Sales[按发货] =\n        CALCULATE ( SUM ( Sales[Amount] ), USERELATIONSHIP ( Sales[ShipDate], 'Date'[Date] ) )\nEVALUATE\n    ROW ( \"按发货\", [按发货] )",
    "docs": "https://dax.guide/userelationship/",
    "examples": [
      {
        "code": "-- 启用未激活的“发货日期”关系后，按发货日期汇总销售额（需模型中已存在该关系）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"OrderDate\", DATETIME, \"ShipDate\", DATETIME, \"Amount\", INTEGER,\n            { { \"2024-01-05\", \"2024-01-08\", 100 }, { \"2024-02-10\", \"2024-02-12\", 200 } }\n        )\n    TABLE 'Date' = DATATABLE ( \"Date\", DATETIME, { { \"2024-01-08\" }, { \"2024-02-12\" } } )\n    MEASURE Sales[按发货] =\n        CALCULATE ( SUM ( Sales[Amount] ), USERELATIONSHIP ( Sales[ShipDate], 'Date'[Date] ) )\nEVALUATE\n    ROW ( \"按发货\", [按发货] )",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "CROSSFILTER",
    "category": "Filter",
    "group": "关系函数",
    "isNew": false,
    "description": "指定两表之间关系的筛选传递方向。",
    "params": "CROSSFILTER ( <LeftColumnName>, <RightColumnName>, <CrossFilterType> )",
    "example": "-- 将产品关系设为双向筛选后再计算销售额（需模型中已存在该关系）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductKey\", INTEGER, \"Amount\", INTEGER,\n            { { 1, 100 }, { 2, 200 } }\n        )\n    TABLE Product =\n        DATATABLE (\n            \"ProductKey\", INTEGER, \"Amount\", INTEGER,\n            { { 1, 100 }, { 2, 200 } }\n        )\n    MEASURE Sales[值] =\n        CALCULATE ( SUM ( Sales[Amount] ), CROSSFILTER ( Product[ProductKey], Sales[ProductKey], BOTH ) )\nEVALUATE\n    ROW ( \"值\", [值] )",
    "docs": "https://dax.guide/crossfilter/",
    "examples": [
      {
        "code": "-- 将产品关系设为双向筛选后再计算销售额（需模型中已存在该关系）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductKey\", INTEGER, \"Amount\", INTEGER,\n            { { 1, 100 }, { 2, 200 } }\n        )\n    TABLE Product =\n        DATATABLE (\n            \"ProductKey\", INTEGER, \"Amount\", INTEGER,\n            { { 1, 100 }, { 2, 200 } }\n        )\n    MEASURE Sales[值] =\n        CALCULATE ( SUM ( Sales[Amount] ), CROSSFILTER ( Product[ProductKey], Sales[ProductKey], BOTH ) )\nEVALUATE\n    ROW ( \"值\", [值] )",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "TREATAS",
    "category": "Filter",
    "group": "关系函数",
    "isNew": false,
    "description": "用一张表的值去模拟对另一张表的筛选。",
    "params": "TREATAS ( <Expression>, <ColumnName> [, <ColumnName> [, … ] ] )",
    "example": "-- 用指定的年份集合约束销售额计算\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Year\", INTEGER, \"Amount\", INTEGER,\n            { { 2023, 100 }, { 2024, 200 }, { 2025, 300 } }\n        )\n    MEASURE Sales[值] =\n        CALCULATE ( SUM ( Sales[Amount] ), TREATAS ( { 2023, 2024 }, Sales[Year] ) )\nEVALUATE\n    ROW ( \"值\", [值] )",
    "docs": "https://dax.guide/treatas/",
    "examples": [
      {
        "code": "-- 用指定的年份集合约束销售额计算\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Year\", INTEGER, \"Amount\", INTEGER,\n            { { 2023, 100 }, { 2024, 200 }, { 2025, 300 } }\n        )\n    MEASURE Sales[值] =\n        CALCULATE ( SUM ( Sales[Amount] ), TREATAS ( { 2023, 2024 }, Sales[Year] ) )\nEVALUATE\n    ROW ( \"值\", [值] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SELECTEDVALUE",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "当仅选中一个值时返回该值，否则返回备用值。",
    "params": "SELECTEDVALUE ( <ColumnName> [, <AlternateResult>] )",
    "example": "-- 取当前所选的单个类别，未唯一选中时返回备选值\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"所选\", CALCULATE ( SELECTEDVALUE ( T[Cat], \"多选\" ), T[Cat] = \"手机\" ) )",
    "docs": "https://dax.guide/selectedvalue/",
    "examples": [
      {
        "code": "-- 取当前所选的单个类别，未唯一选中时返回备选值\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"所选\", CALCULATE ( SELECTEDVALUE ( T[Cat], \"多选\" ), T[Cat] = \"手机\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "HASONEVALUE",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "判断列在当前上下文是否只剩一个值。",
    "params": "HASONEVALUE ( <ColumnName> )",
    "example": "-- 判断当前是否只选中了一个类别\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"唯一\", CALCULATE ( HASONEVALUE ( T[Cat] ), T[Cat] = \"手机\" ) )",
    "docs": "https://dax.guide/hasonevalue/",
    "examples": [
      {
        "code": "-- 判断当前是否只选中了一个类别\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"唯一\", CALCULATE ( HASONEVALUE ( T[Cat] ), T[Cat] = \"手机\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISFILTERED",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "判断列或表是否直接被筛选。",
    "params": "ISFILTERED ( <TableNameOrColumnName> )",
    "example": "-- 判断类别列上是否存在筛选\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"已筛选\", CALCULATE ( ISFILTERED ( T[Cat] ), T[Cat] = \"手机\" ) )",
    "docs": "https://dax.guide/isfiltered/",
    "examples": [
      {
        "code": "-- 判断类别列上是否存在筛选\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"已筛选\", CALCULATE ( ISFILTERED ( T[Cat] ), T[Cat] = \"手机\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISCROSSFILTERED",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "判断列是否受到来自其他列的间接筛选。",
    "params": "ISCROSSFILTERED ( <TableNameOrColumnName> )",
    "example": "-- 判断表是否受到交叉筛选\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"交叉筛选\", CALCULATE ( ISCROSSFILTERED ( T ), T[Cat] = \"手机\" ) )",
    "docs": "https://dax.guide/iscrossfiltered/",
    "examples": [
      {
        "code": "-- 判断表是否受到交叉筛选\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"交叉筛选\", CALCULATE ( ISCROSSFILTERED ( T ), T[Cat] = \"手机\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "KEEPFILTERS",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "叠加新筛选而不覆盖原有筛选上下文。",
    "params": "KEEPFILTERS ( <Expression> )",
    "example": "-- 在保留现有筛选的前提下叠加红色产品筛选\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Color\", STRING, \"Amount\", INTEGER, { { \"红\", 100 }, { \"蓝\", 200 } } )\n    MEASURE Sales[值] =\n        CALCULATE ( SUM ( Sales[Amount] ), KEEPFILTERS ( Sales[Color] = \"红\" ) )\nEVALUATE\n    ROW ( \"值\", [值] )",
    "docs": "https://dax.guide/keepfilters/",
    "examples": [
      {
        "code": "-- 在保留现有筛选的前提下叠加红色产品筛选\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Color\", STRING, \"Amount\", INTEGER, { { \"红\", 100 }, { \"蓝\", 200 } } )\n    MEASURE Sales[值] =\n        CALCULATE ( SUM ( Sales[Amount] ), KEEPFILTERS ( Sales[Color] = \"红\" ) )\nEVALUATE\n    ROW ( \"值\", [值] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "REMOVEFILTERS",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "移除指定表或列上的筛选。",
    "params": "REMOVEFILTERS ( [<TableNameOrColumnName>] [, <ColumnName> [, <ColumnName> [, … ] ] ] )",
    "example": "-- 清除对产品表的筛选后再求和\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Color\", STRING, \"Amount\", INTEGER, { { \"红\", 100 }, { \"蓝\", 200 } } )\n    MEASURE Sales[值] = CALCULATE ( SUM ( Sales[Amount] ), REMOVEFILTERS ( Sales ) )\nEVALUATE\n    ROW ( \"值\", [值] )",
    "docs": "https://dax.guide/removefilters/",
    "examples": [
      {
        "code": "-- 清除对产品表的筛选后再求和\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Color\", STRING, \"Amount\", INTEGER, { { \"红\", 100 }, { \"蓝\", 200 } } )\n    MEASURE Sales[值] = CALCULATE ( SUM ( Sales[Amount] ), REMOVEFILTERS ( Sales ) )\nEVALUATE\n    ROW ( \"值\", [值] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LOOKUPVALUE",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "按匹配条件从列中查找对应的返回值。",
    "params": "LOOKUPVALUE ( <Result_ColumnName>, <Search_ColumnName>, <Search_Value> [, <Search_ColumnName>, <Search_Value> [, … ] ] [, <Alternate_Result>] )",
    "example": "-- 根据产品键查找对应的产品名称\nDEFINE\n    TABLE Product =\n        DATATABLE (\n            \"ProductName\", STRING, \"ProductKey\", INTEGER,\n            { { \"手机\", 12 }, { \"电脑\", 13 } }\n        )\nEVALUATE\n    ROW ( \"名称\", LOOKUPVALUE ( Product[ProductName], Product[ProductKey], 12 ) )",
    "docs": "https://dax.guide/lookupvalue/",
    "examples": [
      {
        "code": "-- 根据产品键查找对应的产品名称\nDEFINE\n    TABLE Product =\n        DATATABLE (\n            \"ProductName\", STRING, \"ProductKey\", INTEGER,\n            { { \"手机\", 12 }, { \"电脑\", 13 } }\n        )\nEVALUATE\n    ROW ( \"名称\", LOOKUPVALUE ( Product[ProductName], Product[ProductKey], 12 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CONTAINS",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "判断表中是否存在满足条件的行。",
    "params": "CONTAINS ( <Table>, <ColumnName>, <Value> [, <ColumnName>, <Value> [, … ] ] )",
    "example": "-- 判断销售表中是否存在金额为 5000 的行\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 5000 }, { 3000 } } )\nEVALUATE\n    ROW ( \"存在\", CONTAINS ( Sales, Sales[Amount], 5000 ) )",
    "docs": "https://dax.guide/contains/",
    "examples": [
      {
        "code": "-- 判断销售表中是否存在金额为 5000 的行\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 5000 }, { 3000 } } )\nEVALUATE\n    ROW ( \"存在\", CONTAINS ( Sales, Sales[Amount], 5000 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CONTAINSROW",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "判断某行的值是否落在给定的一组取值内。",
    "params": "CONTAINSROW ( <Table>, <Value> [, <Value> [, … ] ] )",
    "example": "-- 判断表中是否出现“红”这一行\nDEFINE\n    TABLE Product = DATATABLE ( \"Color\", STRING, { { \"红\" }, { \"蓝\" } } )\nEVALUATE\n    ROW ( \"包含\", CONTAINSROW ( Product, \"红\" ) )",
    "docs": "https://dax.guide/containsrow/",
    "examples": [
      {
        "code": "-- 判断表中是否出现“红”这一行\nDEFINE\n    TABLE Product = DATATABLE ( \"Color\", STRING, { { \"红\" }, { \"蓝\" } } )\nEVALUATE\n    ROW ( \"包含\", CONTAINSROW ( Product, \"红\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "IN",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "运算符，判断某值是否属于右侧给定的值列表。",
    "params": "<scalar> IN <table>",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/in-function-dax"
  },
  {
    "name": "NOT",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "逻辑运算符，对后面的条件取反。",
    "params": "NOT ( <Logical> )",
    "example": "-- 对逻辑条件取反\nEVALUATE\n    ROW ( \"非大额\", NOT ( 5000 > 1000 ) )",
    "docs": "https://dax.guide/not/",
    "examples": [
      {
        "code": "-- 对逻辑条件取反\nEVALUATE\n    ROW ( \"非大额\", NOT ( 5000 > 1000 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ROLLUP",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "在 SUMMARIZE 中生成小计汇总行。",
    "params": "ROLLUP ( <GroupBy_ColumnName> [, <GroupBy_ColumnName> [, … ] ] )",
    "example": "-- 分组汇总并为年份添加小计行\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Year\", INTEGER, \"Amount\", INTEGER,\n            { { \"数码\", 2023, 100 }, { \"数码\", 2024, 200 }, { \"家电\", 2024, 300 } }\n        )\nEVALUATE\n    SUMMARIZE ( Sales, Sales[Category], ROLLUP ( Sales[Year] ), \"金额\", SUM ( Sales[Amount] ) )",
    "docs": "https://dax.guide/rollup/",
    "examples": [
      {
        "code": "-- 分组汇总并为年份添加小计行\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Year\", INTEGER, \"Amount\", INTEGER,\n            { { \"数码\", 2023, 100 }, { \"数码\", 2024, 200 }, { \"家电\", 2024, 300 } }\n        )\nEVALUATE\n    SUMMARIZE ( Sales, Sales[Category], ROLLUP ( Sales[Year] ), \"金额\", SUM ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ROLLUPADDISSUBTOTAL",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "在汇总时增加标识是否为小计的列。",
    "params": "ROLLUPADDISSUBTOTAL ( [<GrandtotalFilter>], <GroupBy_ColumnName>, <Name> [, [<GroupLevelFilter>] [, <GroupBy_ColumnName>, <Name> [, [<GroupLevelFilter>] [, … ] ] ] ] )",
    "example": "-- 汇总并按年添加小计，同时标记是否为小计行\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Year\", INTEGER, \"Amount\", INTEGER,\n            { { \"数码\", 2023, 100 }, { \"数码\", 2024, 200 }, { \"家电\", 2024, 300 } }\n        )\nEVALUATE\n    SUMMARIZECOLUMNS (\n        Sales[Category],\n        ROLLUPADDISSUBTOTAL ( Sales[Year], \"是否小计\" ),\n        \"金额\", SUM ( Sales[Amount] )\n    )",
    "docs": "https://dax.guide/rollupaddissubtotal/",
    "examples": [
      {
        "code": "-- 汇总并按年添加小计，同时标记是否为小计行\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Year\", INTEGER, \"Amount\", INTEGER,\n            { { \"数码\", 2023, 100 }, { \"数码\", 2024, 200 }, { \"家电\", 2024, 300 } }\n        )\nEVALUATE\n    SUMMARIZECOLUMNS (\n        Sales[Category],\n        ROLLUPADDISSUBTOTAL ( Sales[Year], \"是否小计\" ),\n        \"金额\", SUM ( Sales[Amount] )\n    )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ROW",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "用给定列名和表达式构造单行单列表。",
    "params": "ROW ( <Name>, <Expression> [, <Name>, <Expression> [, … ] ] )",
    "example": "-- 用一行返回多个计算结果\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 } } )\nEVALUATE\n    ROW ( \"销售额\", SUM ( Sales[Amount] ), \"行数\", COUNTROWS ( Sales ) )",
    "docs": "https://dax.guide/row/",
    "examples": [
      {
        "code": "-- 用一行返回多个计算结果\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { 300 } } )\nEVALUATE\n    ROW ( \"销售额\", SUM ( Sales[Amount] ), \"行数\", COUNTROWS ( Sales ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NAVIGATE",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": true,
    "description": "在层级结构中按指定方向导航到相邻成员。",
    "params": "NAVIGATE(<expression>, <navigate_axis>[, ...])",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/navigate-function-dax"
  },
  {
    "name": "ADDCOLUMNS",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "在现有表上追加计算得到的派生列。",
    "params": "ADDCOLUMNS ( <Table>, <Name>, <Expression> [, <Name>, <Expression> [, … ] ] )",
    "example": "-- 在类别列表上新增“销售额”列\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    ADDCOLUMNS ( VALUES ( Sales[Category] ), \"销售额\", CALCULATE ( [销售额] ) )",
    "docs": "https://dax.guide/addcolumns/",
    "examples": [
      {
        "code": "-- 在类别列表上新增“销售额”列\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    ADDCOLUMNS ( VALUES ( Sales[Category] ), \"销售额\", CALCULATE ( [销售额] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SELECTCOLUMNS",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "从表中选择并重命名若干列生成新表。",
    "params": "SELECTCOLUMNS ( <Table> [[, <Name>], <Expression> [[, <Name>], <Expression> [, … ] ] ] )",
    "example": "-- 从产品表挑出并重命名两列\nDEFINE\n    TABLE Product =\n        DATATABLE (\n            \"ProductName\", STRING, \"Category\", STRING,\n            { { \"手机\", \"数码\" }, { \"电脑\", \"数码\" }, { \"耳机\", \"配件\" } }\n        )\nEVALUATE\n    SELECTCOLUMNS ( TOPN ( 5, Product ), \"名称\", Product[ProductName], \"类别\", Product[Category] )",
    "docs": "https://dax.guide/selectcolumns/",
    "examples": [
      {
        "code": "-- 从产品表挑出并重命名两列\nDEFINE\n    TABLE Product =\n        DATATABLE (\n            \"ProductName\", STRING, \"Category\", STRING,\n            { { \"手机\", \"数码\" }, { \"电脑\", \"数码\" }, { \"耳机\", \"配件\" } }\n        )\nEVALUATE\n    SELECTCOLUMNS ( TOPN ( 5, Product ), \"名称\", Product[ProductName], \"类别\", Product[Category] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SUMMARIZE",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "按指定分组列对表聚合生成汇总表。",
    "params": "SUMMARIZE ( <Table> [, <GroupBy_ColumnName> [, [<Name>] [, [<Expression>] [, <GroupBy_ColumnName> [, [<Name>] [, [<Expression>] [, … ] ] ] ] ] ] ] )",
    "example": "-- 按类别与年份分组并汇总销售额\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Year\", INTEGER, \"Amount\", INTEGER,\n            { { \"数码\", 2023, 100 }, { \"数码\", 2024, 200 }, { \"家电\", 2024, 300 } }\n        )\nEVALUATE\n    SUMMARIZE ( Sales, Sales[Category], Sales[Year], \"销售额\", SUM ( Sales[Amount] ) )",
    "docs": "https://dax.guide/summarize/",
    "examples": [
      {
        "code": "-- 按类别与年份分组并汇总销售额\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Year\", INTEGER, \"Amount\", INTEGER,\n            { { \"数码\", 2023, 100 }, { \"数码\", 2024, 200 }, { \"家电\", 2024, 300 } }\n        )\nEVALUATE\n    SUMMARIZE ( Sales, Sales[Category], Sales[Year], \"销售额\", SUM ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SUMMARIZECOLUMNS",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "按分组和筛选高效生成汇总表（推荐替代 SUMMARIZE）。",
    "params": "SUMMARIZECOLUMNS ( [<GroupBy_ColumnName> [, [<FilterTable>] [, [<Name>] [, [<Expression>] [, <GroupBy_ColumnName> [, [<FilterTable>] [, [<Name>] [, [<Expression>] [, … ] ] ] ] ] ] ] ] ] )",
    "example": "-- 按类别汇总销售额（推荐写法）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Category], \"销售额\", SUM ( Sales[Amount] ) )",
    "docs": "https://dax.guide/summarizecolumns/",
    "examples": [
      {
        "code": "-- 按类别汇总销售额（推荐写法）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    SUMMARIZECOLUMNS ( Sales[Category], \"销售额\", SUM ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TOPN",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "返回按表达式排序后的前 N 行。",
    "params": "TOPN ( <N_Value>, <Table> [, <OrderBy_Expression> [, [<Order>] [, <OrderBy_Expression> [, [<Order>] [, … ] ] ] ] ] )",
    "example": "-- 取销售额最高的前 2 个产品\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    TOPN ( 2, SUMMARIZECOLUMNS ( Sales[ProductName], \"销售额\", [销售额] ), [销售额], DESC )",
    "docs": "https://dax.guide/topn/",
    "examples": [
      {
        "code": "-- 取销售额最高的前 2 个产品\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    TOPN ( 2, SUMMARIZECOLUMNS ( Sales[ProductName], \"销售额\", [销售额] ), [销售额], DESC )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TOPNSKIP",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "返回按指定顺序排序后跳过前N行、再取前K行的结果表。",
    "params": "TOPNSKIP ( <Rows>, <Skip>, <Table> [, <OrderBy_Expression> [, [<Order>] [, <OrderBy_Expression> [, [<Order>] [, … ] ] ] ] ] )",
    "example": "-- 跳过前 1 名，再取接下来的 2 名（TOPNSKIP 需在 Import 模式数据集中执行）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    TOPNSKIP ( 1, 2, SUMMARIZECOLUMNS ( Sales[ProductName], \"销售额\", [销售额] ), [销售额], DESC )",
    "docs": "https://dax.guide/topnskip/",
    "examples": [
      {
        "code": "-- 跳过前 1 名，再取接下来的 2 名（TOPNSKIP 需在 Import 模式数据集中执行）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    TOPNSKIP ( 1, 2, SUMMARIZECOLUMNS ( Sales[ProductName], \"销售额\", [销售额] ), [销售额], DESC )",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "GENERATE",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "对两张表的每行组合求叉积，仅保留第二张表有匹配的第一张表行。",
    "params": "GENERATE ( <Table1>, <Table2> )",
    "example": "-- 将类别与筛选后的销售行逐行组合\nDEFINE\n    TABLE Cat = DATATABLE ( \"Category\", STRING, { { \"数码\" }, { \"家电\" } } )\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    GENERATE ( Cat, FILTER ( Sales, Sales[Category] = Cat[Category] ) )",
    "docs": "https://dax.guide/generate/",
    "examples": [
      {
        "code": "-- 将类别与筛选后的销售行逐行组合\nDEFINE\n    TABLE Cat = DATATABLE ( \"Category\", STRING, { { \"数码\" }, { \"家电\" } } )\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    GENERATE ( Cat, FILTER ( Sales, Sales[Category] = Cat[Category] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "GENERATEALL",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "与GENERATE类似，但保留第一张表全部行，即使第二张表无匹配。",
    "params": "GENERATEALL ( <Table1>, <Table2> )",
    "example": "-- 与 GENERATE 类似，但保留左表所有行（无匹配也保留）\nDEFINE\n    TABLE Cat = DATATABLE ( \"Category\", STRING, { { \"数码\" }, { \"家电\" }, { \"配件\" } } )\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    GENERATEALL ( Cat, FILTER ( Sales, Sales[Category] = Cat[Category] ) )",
    "docs": "https://dax.guide/generateall/",
    "examples": [
      {
        "code": "-- 与 GENERATE 类似，但保留左表所有行（无匹配也保留）\nDEFINE\n    TABLE Cat = DATATABLE ( \"Category\", STRING, { { \"数码\" }, { \"家电\" }, { \"配件\" } } )\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    GENERATEALL ( Cat, FILTER ( Sales, Sales[Category] = Cat[Category] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CROSSJOIN",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "返回两张或多张表的笛卡尔积，即所有行的可能组合。",
    "params": "CROSSJOIN ( <Table> [, <Table> [, … ] ] )",
    "example": "-- 对类别与年份做笛卡尔积\nDEFINE\n    TABLE A = DATATABLE ( \"Category\", STRING, { { \"数码\" }, { \"家电\" } } )\n    TABLE B = DATATABLE ( \"Year\", INTEGER, { { 2023 }, { 2024 } } )\nEVALUATE\n    CROSSJOIN ( A, B )",
    "docs": "https://dax.guide/crossjoin/",
    "examples": [
      {
        "code": "-- 对类别与年份做笛卡尔积\nDEFINE\n    TABLE A = DATATABLE ( \"Category\", STRING, { { \"数码\" }, { \"家电\" } } )\n    TABLE B = DATATABLE ( \"Year\", INTEGER, { { 2023 }, { 2024 } } )\nEVALUATE\n    CROSSJOIN ( A, B )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NATURALINNERJOIN",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "基于同名同类型列对两张表做内连接，仅保留相互匹配的行。",
    "params": "NATURALINNERJOIN ( <LeftTable>, <RightTable> )",
    "example": "-- 按同名键“Cat”内连接两张表\nDEFINE\n    TABLE Base = DATATABLE ( \"Cat\", STRING, { { \"数码\" }, { \"家电\" } } )\nEVALUATE\n    TOPN ( 5,\n        NATURALINNERJOIN (\n            SELECTCOLUMNS ( Base, \"Cat\", Base[Cat], \"X\", 1 ),\n            SELECTCOLUMNS ( Base, \"Cat\", Base[Cat], \"Y\", 10 )\n        )\n    )",
    "docs": "https://dax.guide/naturalinnerjoin/",
    "examples": [
      {
        "code": "-- 按同名键“Cat”内连接两张表\nDEFINE\n    TABLE Base = DATATABLE ( \"Cat\", STRING, { { \"数码\" }, { \"家电\" } } )\nEVALUATE\n    TOPN ( 5,\n        NATURALINNERJOIN (\n            SELECTCOLUMNS ( Base, \"Cat\", Base[Cat], \"X\", 1 ),\n            SELECTCOLUMNS ( Base, \"Cat\", Base[Cat], \"Y\", 10 )\n        )\n    )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NATURALLEFTOUTERJOIN",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "基于同名同类型列做左外连接，保留左表所有行并补右表匹配。",
    "params": "NATURALLEFTOUTERJOIN ( <LeftTable>, <RightTable> )",
    "example": "-- 按同名键“Cat”左外连接两张表（保留左表无匹配的行）\nDEFINE\n    TABLE Base = DATATABLE ( \"Cat\", STRING, { { \"数码\" }, { \"家电\" }, { \"配件\" } } )\nEVALUATE\n    TOPN ( 5,\n        NATURALLEFTOUTERJOIN (\n            SELECTCOLUMNS ( Base, \"Cat\", Base[Cat], \"X\", 1 ),\n            SELECTCOLUMNS ( TOPN ( 2, Base ), \"Cat\", Base[Cat], \"Y\", 10 )\n        )\n    )",
    "docs": "https://dax.guide/naturalleftouterjoin/",
    "examples": [
      {
        "code": "-- 按同名键“Cat”左外连接两张表（保留左表无匹配的行）\nDEFINE\n    TABLE Base = DATATABLE ( \"Cat\", STRING, { { \"数码\" }, { \"家电\" }, { \"配件\" } } )\nEVALUATE\n    TOPN ( 5,\n        NATURALLEFTOUTERJOIN (\n            SELECTCOLUMNS ( Base, \"Cat\", Base[Cat], \"X\", 1 ),\n            SELECTCOLUMNS ( TOPN ( 2, Base ), \"Cat\", Base[Cat], \"Y\", 10 )\n        )\n    )",
        "tryit": null
      }
    ]
  },
  {
    "name": "UNION",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "将结构相同的两张或多张表上下拼接成一张表。",
    "params": "UNION ( <Table>, <Table> [, <Table> [, … ] ] )",
    "example": "-- 合并两个查询结果（按位置对齐列）\nEVALUATE\n    UNION ( ROW ( \"A\", 1 ), ROW ( \"B\", 2 ) )",
    "docs": "https://dax.guide/union/",
    "examples": [
      {
        "code": "-- 合并两个查询结果（按位置对齐列）\nEVALUATE\n    UNION ( ROW ( \"A\", 1 ), ROW ( \"B\", 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "INTERSECT",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "返回同时出现在两个表中的行，即对两表取交集。",
    "params": "INTERSECT ( <LeftTable>, <RightTable> )",
    "example": "-- 取两个表的交集\nDEFINE\n    TABLE A = DATATABLE ( \"Category\", STRING, { { \"手机\" }, { \"电脑\" } } )\n    TABLE B = DATATABLE ( \"Category\", STRING, { { \"手机\" }, { \"平板\" } } )\nEVALUATE\n    INTERSECT ( A, B )",
    "docs": "https://dax.guide/intersect/",
    "examples": [
      {
        "code": "-- 取两个表的交集\nDEFINE\n    TABLE A = DATATABLE ( \"Category\", STRING, { { \"手机\" }, { \"电脑\" } } )\n    TABLE B = DATATABLE ( \"Category\", STRING, { { \"手机\" }, { \"平板\" } } )\nEVALUATE\n    INTERSECT ( A, B )",
        "tryit": null
      }
    ]
  },
  {
    "name": "EXCEPT",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "返回在第一张表中但不在第二张表中的行，即对两表取差集。",
    "params": "EXCEPT ( <LeftTable>, <RightTable> )",
    "example": "-- 取左表有而右表没有的类别\nDEFINE\n    TABLE A = DATATABLE ( \"Category\", STRING, { { \"手机\" }, { \"电脑\" } } )\n    TABLE B = DATATABLE ( \"Category\", STRING, { { \"手机\" }, { \"平板\" } } )\nEVALUATE\n    EXCEPT ( A, B )",
    "docs": "https://dax.guide/except/",
    "examples": [
      {
        "code": "-- 取左表有而右表没有的类别\nDEFINE\n    TABLE A = DATATABLE ( \"Category\", STRING, { { \"手机\" }, { \"电脑\" } } )\n    TABLE B = DATATABLE ( \"Category\", STRING, { { \"手机\" }, { \"平板\" } } )\nEVALUATE\n    EXCEPT ( A, B )",
        "tryit": null
      }
    ]
  },
  {
    "name": "GROUPBY",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "按指定列分组并在每组上做聚合，需配合聚合表达式使用。",
    "params": "GROUPBY ( <Table> [, <GroupBy_ColumnName> [, [<Name>] [, [<Expression>] [, <GroupBy_ColumnName> [, [<Name>] [, [<Expression>] [, … ] ] ] ] ] ] ] )",
    "example": "-- 按类别分组并用 CURRENTGROUP 做组内聚合\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    GROUPBY ( Sales, Sales[Category], \"销售额\", SUMX ( CURRENTGROUP (), Sales[Amount] ) )",
    "docs": "https://dax.guide/groupby/",
    "examples": [
      {
        "code": "-- 按类别分组并用 CURRENTGROUP 做组内聚合\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    GROUPBY ( Sales, Sales[Category], \"销售额\", SUMX ( CURRENTGROUP (), Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DATATABLE",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "在表达式中直接构造一张带列名和数据类型的常量表。",
    "params": "DATATABLE ( <Name>, <DataType> [, <Name>, <DataType> [, … ] ], <Data> )",
    "example": "-- 在查询中直接构造一张内存表\nEVALUATE\n    DATATABLE ( \"名称\", STRING, \"数量\", INTEGER, { { \"手机\", 10 }, { \"电脑\", 5 } } )",
    "docs": "https://dax.guide/datatable/",
    "examples": [
      {
        "code": "-- 在查询中直接构造一张内存表\nEVALUATE\n    DATATABLE ( \"名称\", STRING, \"数量\", INTEGER, { { \"手机\", 10 }, { \"电脑\", 5 } } )",
        "tryit": null
      }
    ]
  },
  {
    "name": "WINDOW",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": true,
    "description": "返回相对当前行、按排序确定的窗口区间内的所有行。",
    "params": "WINDOW ( <From> [, <FromType>], <To> [, <ToType>] [, <Relation>] [, <OrderBy>] [, <Blanks>] [, <PartitionBy>] [, <MatchBy>] [, <Reset>] )",
    "example": "-- 取按销售额排序后的第 1 到第 3 行构成的窗口\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    WINDOW ( 1, ABS, 3, ABS,\n        SUMMARIZECOLUMNS ( Sales[ProductName], \"销售额\", [销售额] ),\n        ORDERBY ( [销售额], DESC )\n    )",
    "docs": "https://dax.guide/window/",
    "examples": [
      {
        "code": "-- 取按销售额排序后的第 1 到第 3 行构成的窗口\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    WINDOW ( 1, ABS, 3, ABS,\n        SUMMARIZECOLUMNS ( Sales[ProductName], \"销售额\", [销售额] ),\n        ORDERBY ( [销售额], DESC )\n    )",
        "tryit": null
      }
    ]
  },
  {
    "name": "OFFSET",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": true,
    "description": "返回相对当前行偏移指定行数位置的行。",
    "params": "OFFSET ( <Delta> [, <Relation>] [, <OrderBy>] [, <Blanks>] [, <PartitionBy>] [, <MatchBy>] [, <Reset>] )",
    "example": "-- 跳过前 2 行后返回剩余结果\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    OFFSET ( 2,\n        SUMMARIZECOLUMNS ( Sales[ProductName], \"销售额\", [销售额] ),\n        ORDERBY ( [销售额], DESC )\n    )",
    "docs": "https://dax.guide/offset/",
    "examples": [
      {
        "code": "-- 跳过前 2 行后返回剩余结果\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    OFFSET ( 2,\n        SUMMARIZECOLUMNS ( Sales[ProductName], \"销售额\", [销售额] ),\n        ORDERBY ( [销售额], DESC )\n    )",
        "tryit": null
      }
    ]
  },
  {
    "name": "INDEX",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": true,
    "description": "返回按排序后指定绝对位置序号对应的那一行。",
    "params": "INDEX ( <Position> [, <Relation>] [, <OrderBy>] [, <Blanks>] [, <PartitionBy>] [, <MatchBy>] [, <Reset>] )",
    "example": "-- 取按销售额排序后的第 2 行\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    INDEX ( 2,\n        SUMMARIZECOLUMNS ( Sales[ProductName], \"销售额\", [销售额] ),\n        ORDERBY ( [销售额], DESC )\n    )",
    "docs": "https://dax.guide/index/",
    "examples": [
      {
        "code": "-- 取按销售额排序后的第 2 行\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"ProductName\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\n    MEASURE Sales[销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    INDEX ( 2,\n        SUMMARIZECOLUMNS ( Sales[ProductName], \"销售额\", [销售额] ),\n        ORDERBY ( [销售额], DESC )\n    )",
        "tryit": null
      }
    ]
  },
  {
    "name": "RANGE",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": true,
    "description": "返回从当前行起、按起止偏移界定的相邻一段行。",
    "params": "RANGE ( <Step> [, <IncludeCurrent>] [, <Axis>] [, <OrderBy>] [, <Blanks>] [, <Reset>] )",
    "example": "",
    "docs": "https://dax.guide/range/"
  },
  {
    "name": "PARTITIONBY",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "在窗口函数中指定分区列，使计算在各分区内独立进行。",
    "params": "PARTITIONBY ( [<PartitionBy_ColumnName> [, <PartitionBy_ColumnName> [, … ] ] ] )",
    "example": "",
    "docs": "https://dax.guide/partitionby/"
  },
  {
    "name": "ORDERBY",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "在窗口或查询中指定排序所依据的表达式及升降方向。",
    "params": "ORDERBY ( [<OrderBy_Expression> [, [<OrderBy_Direction>] [, <OrderBy_Expression> [, [<OrderBy_Direction>] [, … ] ] ] ] ] )",
    "example": "",
    "docs": "https://dax.guide/orderby/"
  },
  {
    "name": "CURRENTGROUP",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "在GROUPBY的聚合表达式中代表当前分组对应的子表。",
    "params": "CURRENTGROUP ( )",
    "example": "-- 在 GROUPBY 中引用当前分组以做组内平均\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    GROUPBY ( Sales, Sales[Category], \"平均额\", AVERAGEX ( CURRENTGROUP (), Sales[Amount] ) )",
    "docs": "https://dax.guide/currentgroup/",
    "examples": [
      {
        "code": "-- 在 GROUPBY 中引用当前分组以做组内平均\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    GROUPBY ( Sales, Sales[Category], \"平均额\", AVERAGEX ( CURRENTGROUP (), Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PATH",
    "category": "Parent and Child",
    "group": "父函数和子函数",
    "isNew": false,
    "description": "返回以分隔符连接的祖先链，常用于员工与经理的父子层级。",
    "params": "PATH ( <ID_ColumnName>, <Parent_ColumnName> )",
    "example": "-- 根据员工 ID 与上级 ID 生成层级路径\nDEFINE\n    TABLE Employee =\n        DATATABLE (\n            \"ID\", INTEGER, \"ManagerID\", INTEGER,\n            { { 1, BLANK () }, { 2, 1 }, { 3, 2 } }\n        )\nEVALUATE\n    ADDCOLUMNS ( Employee, \"路径\", PATH ( Employee[ID], Employee[ManagerID] ) )",
    "docs": "https://dax.guide/path/",
    "examples": [
      {
        "code": "-- 根据员工 ID 与上级 ID 生成层级路径\nDEFINE\n    TABLE Employee =\n        DATATABLE (\n            \"ID\", INTEGER, \"ManagerID\", INTEGER,\n            { { 1, BLANK () }, { 2, 1 }, { 3, 2 } }\n        )\nEVALUATE\n    ADDCOLUMNS ( Employee, \"路径\", PATH ( Employee[ID], Employee[ManagerID] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PATHITEM",
    "category": "Parent and Child",
    "group": "父函数和子函数",
    "isNew": false,
    "description": "返回路径字符串中从左起第N个位置上的项。",
    "params": "PATHITEM ( <Path>, <Position> [, <Type>] )",
    "example": "-- 取层级路径中的第 2 个节点\nEVALUATE\n    ROW ( \"上级\", PATHITEM ( \"1|2|3\", 2 ) )",
    "docs": "https://dax.guide/pathitem/",
    "examples": [
      {
        "code": "-- 取层级路径中的第 2 个节点\nEVALUATE\n    ROW ( \"上级\", PATHITEM ( \"1|2|3\", 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PATHITEMREVERSE",
    "category": "Parent and Child",
    "group": "父函数和子函数",
    "isNew": false,
    "description": "返回路径字符串中从右起第N个位置上的项。",
    "params": "PATHITEMREVERSE ( <Path>, <Position> [, <Type>] )",
    "example": "-- 从末端起取路径的第 1 个节点\nEVALUATE\n    ROW ( \"末级\", PATHITEMREVERSE ( \"1|2|3\", 1 ) )",
    "docs": "https://dax.guide/pathitemreverse/",
    "examples": [
      {
        "code": "-- 从末端起取路径的第 1 个节点\nEVALUATE\n    ROW ( \"末级\", PATHITEMREVERSE ( \"1|2|3\", 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PATHCONTAINS",
    "category": "Parent and Child",
    "group": "父函数和子函数",
    "isNew": false,
    "description": "判断某个ID是否出现在指定的路径中。",
    "params": "PATHCONTAINS ( <Path>, <Item> )",
    "example": "-- 判断层级路径是否包含节点 2\nEVALUATE\n    ROW ( \"包含\", PATHCONTAINS ( \"1|2|3\", 2 ) )",
    "docs": "https://dax.guide/pathcontains/",
    "examples": [
      {
        "code": "-- 判断层级路径是否包含节点 2\nEVALUATE\n    ROW ( \"包含\", PATHCONTAINS ( \"1|2|3\", 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PATHLENGTH",
    "category": "Parent and Child",
    "group": "父函数和子函数",
    "isNew": false,
    "description": "返回路径中项的个数，即该层级结构的深度。",
    "params": "PATHLENGTH ( <Path> )",
    "example": "-- 返回层级路径的节点深度\nEVALUATE\n    ROW ( \"深度\", PATHLENGTH ( \"1|2|3\" ) )",
    "docs": "https://dax.guide/pathlength/",
    "examples": [
      {
        "code": "-- 返回层级路径的节点深度\nEVALUATE\n    ROW ( \"深度\", PATHLENGTH ( \"1|2|3\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "IF",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "根据条件为真或为假返回两个不同的结果。",
    "params": "IF ( <LogicalTest>, <ResultIfTrue> [, <ResultIfFalse>] )",
    "example": "-- 根据销售额是否达标返回不同文本\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 60000 }, { 70000 } } )\n    MEASURE Sales[达标] = IF ( SUM ( Sales[Amount] ) > 100000, \"达标\", \"未达标\" )\nEVALUATE\n    ROW ( \"结果\", [达标] )",
    "docs": "https://dax.guide/if/",
    "examples": [
      {
        "code": "-- 根据销售额是否达标返回不同文本\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 60000 }, { 70000 } } )\n    MEASURE Sales[达标] = IF ( SUM ( Sales[Amount] ) > 100000, \"达标\", \"未达标\" )\nEVALUATE\n    ROW ( \"结果\", [达标] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "IF.EAGER",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "与IF功能相同，但强制同时立即求值两个分支。",
    "params": "IF.EAGER ( <LogicalTest>, <ResultIfTrue> [, <ResultIfFalse>] )",
    "example": "-- 与 IF 类似，但采用急切求值（先计算分支）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 60000 }, { 70000 } } )\n    MEASURE Sales[结果] = IF.EAGER ( SUM ( Sales[Amount] ) > 100000, \"达标\", \"未达标\" )\nEVALUATE\n    ROW ( \"结果\", [结果] )",
    "docs": "https://dax.guide/if-eager/",
    "examples": [
      {
        "code": "-- 与 IF 类似，但采用急切求值（先计算分支）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 60000 }, { 70000 } } )\n    MEASURE Sales[结果] = IF.EAGER ( SUM ( Sales[Amount] ) > 100000, \"达标\", \"未达标\" )\nEVALUATE\n    ROW ( \"结果\", [结果] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SWITCH",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "依次匹配多个条件，返回首个命中分支的结果。",
    "params": "SWITCH ( <Expression>, <Value>, <Result> [, <Value>, <Result> [, … ] ] [, <Else>] )",
    "example": "-- 按销售额区间返回等级\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 60000 }, { 70000 } } )\n    MEASURE Sales[等级] =\n        SWITCH ( TRUE (), SUM ( Sales[Amount] ) > 100000, \"A\", SUM ( Sales[Amount] ) > 50000, \"B\", \"C\" )\nEVALUATE\n    ROW ( \"等级\", [等级] )",
    "docs": "https://dax.guide/switch/",
    "examples": [
      {
        "code": "-- 按销售额区间返回等级\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 60000 }, { 70000 } } )\n    MEASURE Sales[等级] =\n        SWITCH ( TRUE (), SUM ( Sales[Amount] ) > 100000, \"A\", SUM ( Sales[Amount] ) > 50000, \"B\", \"C\" )\nEVALUATE\n    ROW ( \"等级\", [等级] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TRUE",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "返回DAX逻辑常量“真”，表示条件成立。",
    "params": "TRUE ( )",
    "example": "-- 返回逻辑真值\nEVALUATE\n    ROW ( \"真\", TRUE () )",
    "docs": "https://dax.guide/true/",
    "examples": [
      {
        "code": "-- 返回逻辑真值\nEVALUATE\n    ROW ( \"真\", TRUE () )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FALSE",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "返回DAX逻辑常量“假”，表示条件不成立。",
    "params": "FALSE ( )",
    "example": "-- 返回逻辑假值\nEVALUATE\n    ROW ( \"假\", FALSE () )",
    "docs": "https://dax.guide/false/",
    "examples": [
      {
        "code": "-- 返回逻辑假值\nEVALUATE\n    ROW ( \"假\", FALSE () )",
        "tryit": null
      }
    ]
  },
  {
    "name": "AND",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "判断两个逻辑值是否同时为真，并返回结果。",
    "params": "AND ( <Logical1>, <Logical2> )",
    "example": "-- 判断两个条件是否同时成立\nEVALUATE\n    ROW ( \"成立\", AND ( 5 > 3, 2 < 4 ) )",
    "docs": "https://dax.guide/and/",
    "examples": [
      {
        "code": "-- 判断两个条件是否同时成立\nEVALUATE\n    ROW ( \"成立\", AND ( 5 > 3, 2 < 4 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "OR",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "判断两个逻辑值是否至少有一个为真，并返回结果。",
    "params": "OR ( <Logical1>, <Logical2> )",
    "example": "-- 判断两个条件是否至少一个成立\nEVALUATE\n    ROW ( \"成立\", OR ( 5 < 3, 2 < 4 ) )",
    "docs": "https://dax.guide/or/",
    "examples": [
      {
        "code": "-- 判断两个条件是否至少一个成立\nEVALUATE\n    ROW ( \"成立\", OR ( 5 < 3, 2 < 4 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COALESCE",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "依次返回参数中第一个非空（非BLANK）的值。",
    "params": "COALESCE ( <Value1>, <Value2> [, <ValueN> [, … ] ] )",
    "example": "-- 依次返回第一个非空值\nEVALUATE\n    ROW ( \"值\", COALESCE ( BLANK (), BLANK (), 100 ) )",
    "docs": "https://dax.guide/coalesce/",
    "examples": [
      {
        "code": "-- 依次返回第一个非空值\nEVALUATE\n    ROW ( \"值\", COALESCE ( BLANK (), BLANK (), 100 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "BLANK",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "返回DAX中的空值，表示缺失或不存在的数据。",
    "params": "BLANK ( )",
    "example": "-- 返回空值（常用于缺失数据占位）\nEVALUATE\n    ROW ( \"空\", BLANK () )",
    "docs": "https://dax.guide/blank/",
    "examples": [
      {
        "code": "-- 返回空值（常用于缺失数据占位）\nEVALUATE\n    ROW ( \"空\", BLANK () )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISBLANK",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "判断给定的值是否为空值（BLANK）。",
    "params": "ISBLANK ( <Value> )",
    "example": "-- 判断计算结果是否为空\nEVALUATE\n    ROW ( \"是否空\", ISBLANK ( BLANK () ) )",
    "docs": "https://dax.guide/isblank/",
    "examples": [
      {
        "code": "-- 判断计算结果是否为空\nEVALUATE\n    ROW ( \"是否空\", ISBLANK ( BLANK () ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISEMPTY",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "判断某张表是否没有任何行（为空）。",
    "params": "ISEMPTY ( <Table> )",
    "example": "",
    "docs": "https://dax.guide/isempty/"
  },
  {
    "name": "ISERROR",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "判断表达式求值过程中是否产生了错误。",
    "params": "ISERROR ( <Value> )",
    "example": "-- 判断表达式是否产生错误\nEVALUATE\n    ROW ( \"出错\", ISERROR ( 1 / 0 ) )",
    "docs": "https://dax.guide/iserror/",
    "examples": [
      {
        "code": "-- 判断表达式是否产生错误\nEVALUATE\n    ROW ( \"出错\", ISERROR ( 1 / 0 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "IFERROR",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "当表达式出错时返回指定的替代值，否则返回原结果。",
    "params": "IFERROR ( <Value>, <ValueIfError> )",
    "example": "-- 出错时返回 0 而不是错误\nEVALUATE\n    ROW ( \"结果\", IFERROR ( 1 / 0, 0 ) )",
    "docs": "https://dax.guide/iferror/",
    "examples": [
      {
        "code": "-- 出错时返回 0 而不是错误\nEVALUATE\n    ROW ( \"结果\", IFERROR ( 1 / 0, 0 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ERROR",
    "category": "Logical",
    "group": "逻辑函数",
    "isNew": false,
    "description": "主动抛出一个错误，常用于数据校验逻辑。",
    "params": "ERROR ( <ErrorText> )",
    "example": "",
    "docs": "https://dax.guide/error/"
  },
  {
    "name": "ISNUMBER",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断给定值的类型是否为数值类型。",
    "params": "ISNUMBER ( <Value> )",
    "example": "-- 判断值是否为数字\nEVALUATE\n    ROW ( \"数字\", ISNUMBER ( 123 ) )",
    "docs": "https://dax.guide/isnumber/",
    "examples": [
      {
        "code": "-- 判断值是否为数字\nEVALUATE\n    ROW ( \"数字\", ISNUMBER ( 123 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISTEXT",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断给定值的类型是否为文本类型。",
    "params": "ISTEXT ( <Value> )",
    "example": "-- 判断值是否为文本\nEVALUATE\n    ROW ( \"文本\", ISTEXT ( \"abc\" ) )",
    "docs": "https://dax.guide/istext/",
    "examples": [
      {
        "code": "-- 判断值是否为文本\nEVALUATE\n    ROW ( \"文本\", ISTEXT ( \"abc\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISNONTEXT",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断值是否不是文本，包含空值也算非文本。",
    "params": "ISNONTEXT ( <Value> )",
    "example": "-- 判断值是否不是文本\nEVALUATE\n    ROW ( \"非文本\", ISNONTEXT ( 123 ) )",
    "docs": "https://dax.guide/isnontext/",
    "examples": [
      {
        "code": "-- 判断值是否不是文本\nEVALUATE\n    ROW ( \"非文本\", ISNONTEXT ( 123 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISLOGICAL",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断值是否为逻辑值（真或假）。",
    "params": "ISLOGICAL ( <Value> )",
    "example": "-- 判断值是否为逻辑值\nEVALUATE\n    ROW ( \"逻辑\", ISLOGICAL ( TRUE () ) )",
    "docs": "https://dax.guide/islogical/",
    "examples": [
      {
        "code": "-- 判断值是否为逻辑值\nEVALUATE\n    ROW ( \"逻辑\", ISLOGICAL ( TRUE () ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISDATE",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断给定值是否能被识别为有效日期。",
    "params": "ISDATE(<value>)",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/isdate-function-dax"
  },
  {
    "name": "CONTAINSSTRING",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断文本中是否包含某子串，不区分大小写。",
    "params": "CONTAINSSTRING ( <WithinText>, <FindText> )",
    "example": "-- 判断产品名是否包含“手机”\nEVALUATE\n    ROW ( \"包含\", CONTAINSSTRING ( \"智能手机\", \"手机\" ) )",
    "docs": "https://dax.guide/containsstring/",
    "examples": [
      {
        "code": "-- 判断产品名是否包含“手机”\nEVALUATE\n    ROW ( \"包含\", CONTAINSSTRING ( \"智能手机\", \"手机\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CONTAINSSTRINGEXACT",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断文本中是否包含某子串，区分大小写。",
    "params": "CONTAINSSTRINGEXACT ( <WithinText>, <FindText> )",
    "example": "-- 区分大小写判断是否包含“Pro”\nEVALUATE\n    ROW ( \"包含\", CONTAINSSTRINGEXACT ( \"iPhone Pro\", \"Pro\" ) )",
    "docs": "https://dax.guide/containsstringexact/",
    "examples": [
      {
        "code": "-- 区分大小写判断是否包含“Pro”\nEVALUATE\n    ROW ( \"包含\", CONTAINSSTRINGEXACT ( \"iPhone Pro\", \"Pro\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FORMAT",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "按指定的格式代码将数值或日期转换为文本。",
    "params": "FORMAT ( <Value>, <Format> [, <LocaleName>] )",
    "example": "-- 将日期格式化为中文“年月日”\nEVALUATE\n    ROW ( \"格式化\", FORMAT ( DATE ( 2024, 1, 15 ), \"yyyy年mm月dd日\" ) )",
    "docs": "https://dax.guide/format/",
    "examples": [
      {
        "code": "-- 将日期格式化为中文“年月日”\nEVALUATE\n    ROW ( \"格式化\", FORMAT ( DATE ( 2024, 1, 15 ), \"yyyy年mm月dd日\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ABS",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数值的绝对值，即去掉符号后的大小。",
    "params": "ABS ( <Number> )",
    "example": "-- 取数值的绝对值\nEVALUATE\n    ROW ( \"绝对值\", ABS ( -15 ) )",
    "docs": "https://dax.guide/abs/",
    "examples": [
      {
        "code": "-- 取数值的绝对值\nEVALUATE\n    ROW ( \"绝对值\", ABS ( -15 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SIGN",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数值的符号，结果为正一、负一或零。",
    "params": "SIGN ( <Number> )",
    "example": "-- 返回数值的符号（-1、0 或 1）\nEVALUATE\n    ROW ( \"符号\", SIGN ( -15 ) )",
    "docs": "https://dax.guide/sign/",
    "examples": [
      {
        "code": "-- 返回数值的符号（-1、0 或 1）\nEVALUATE\n    ROW ( \"符号\", SIGN ( -15 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "INT",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "将数值向下取整为最接近的整数（趋向负无穷）。",
    "params": "INT ( <Number> )",
    "example": "-- 向下取整到最接近的整数\nEVALUATE\n    ROW ( \"整数\", INT ( 12.9 ) )",
    "docs": "https://dax.guide/int/",
    "examples": [
      {
        "code": "-- 向下取整到最接近的整数\nEVALUATE\n    ROW ( \"整数\", INT ( 12.9 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TRUNC",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "截断小数部分返回整数，朝零方向舍去。",
    "params": "TRUNC ( <Number> [, <NumberOfDigits>] )",
    "example": "-- 截断小数部分（可保留指定位数）\nEVALUATE\n    ROW ( \"截断\", TRUNC ( 12.987, 1 ) )",
    "docs": "https://dax.guide/trunc/",
    "examples": [
      {
        "code": "-- 截断小数部分（可保留指定位数）\nEVALUATE\n    ROW ( \"截断\", TRUNC ( 12.987, 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ROUND",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "按指定位数对数值进行四舍五入。",
    "params": "ROUND ( <Number>, <NumberOfDigits> )",
    "example": "-- 按指定位数四舍五入\nEVALUATE\n    ROW ( \"四舍五入\", ROUND ( 12.567, 2 ) )",
    "docs": "https://dax.guide/round/",
    "examples": [
      {
        "code": "-- 按指定位数四舍五入\nEVALUATE\n    ROW ( \"四舍五入\", ROUND ( 12.567, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ROUNDUP",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "向上（远离零）舍入到指定的小数位数。",
    "params": "ROUNDUP ( <Number>, <NumberOfDigits> )",
    "example": "-- 远离零方向向上舍入\nEVALUATE\n    ROW ( \"向上\", ROUNDUP ( 12.111, 2 ) )",
    "docs": "https://dax.guide/roundup/",
    "examples": [
      {
        "code": "-- 远离零方向向上舍入\nEVALUATE\n    ROW ( \"向上\", ROUNDUP ( 12.111, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ROUNDDOWN",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "向下（朝零）舍去到指定的小数位数。",
    "params": "ROUNDDOWN ( <Number>, <NumberOfDigits> )",
    "example": "-- 靠近零方向向下舍入\nEVALUATE\n    ROW ( \"向下\", ROUNDDOWN ( 12.999, 2 ) )",
    "docs": "https://dax.guide/rounddown/",
    "examples": [
      {
        "code": "-- 靠近零方向向下舍入\nEVALUATE\n    ROW ( \"向下\", ROUNDDOWN ( 12.999, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CEILING",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "向上舍入到指定有效数字的最近倍数。",
    "params": "CEILING ( <Number>, <Significance> )",
    "example": "-- 按指定基数向上取整\nEVALUATE\n    ROW ( \"上限\", CEILING ( 12.1, 5 ) )",
    "docs": "https://dax.guide/ceiling/",
    "examples": [
      {
        "code": "-- 按指定基数向上取整\nEVALUATE\n    ROW ( \"上限\", CEILING ( 12.1, 5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FLOOR",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "向下舍入到指定有效数字的最近倍数。",
    "params": "FLOOR ( <Number>, <Significance> )",
    "example": "-- 按指定基数向下取整\nEVALUATE\n    ROW ( \"下限\", FLOOR ( 12.9, 5 ) )",
    "docs": "https://dax.guide/floor/",
    "examples": [
      {
        "code": "-- 按指定基数向下取整\nEVALUATE\n    ROW ( \"下限\", FLOOR ( 12.9, 5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MOD",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回两数相除之后剩余的余数部分。",
    "params": "MOD ( <Number>, <Divisor> )",
    "example": "-- 返回两数相除的余数\nEVALUATE\n    ROW ( \"余数\", MOD ( 17, 5 ) )",
    "docs": "https://dax.guide/mod/",
    "examples": [
      {
        "code": "-- 返回两数相除的余数\nEVALUATE\n    ROW ( \"余数\", MOD ( 17, 5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "QUOTIENT",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回两数相除的整数商，舍去余数部分。",
    "params": "QUOTIENT ( <Numerator>, <Denominator> )",
    "example": "-- 返回两数相除的整数商\nEVALUATE\n    ROW ( \"商\", QUOTIENT ( 17, 5 ) )",
    "docs": "https://dax.guide/quotient/",
    "examples": [
      {
        "code": "-- 返回两数相除的整数商\nEVALUATE\n    ROW ( \"商\", QUOTIENT ( 17, 5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DIVIDE",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "执行除法运算，并在除数为零时返回安全的替代值。",
    "params": "DIVIDE ( <Numerator>, <Denominator> [, <AlternateResult>] )",
    "example": "-- 安全除法，除零时返回空而非错误\nEVALUATE\n    ROW ( \"结果\", DIVIDE ( 10, 0 ) )",
    "docs": "https://dax.guide/divide/",
    "examples": [
      {
        "code": "-- 安全除法，除零时返回空而非错误\nEVALUATE\n    ROW ( \"结果\", DIVIDE ( 10, 0 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "POWER",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回某底数提升到指定指数后的幂。",
    "params": "POWER ( <Number>, <Power> )",
    "example": "-- 计算 2 的 10 次方\nEVALUATE\n    ROW ( \"幂\", POWER ( 2, 10 ) )",
    "docs": "https://dax.guide/power/",
    "examples": [
      {
        "code": "-- 计算 2 的 10 次方\nEVALUATE\n    ROW ( \"幂\", POWER ( 2, 10 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SQRT",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回某数值的非负平方根，即其算术平方根。",
    "params": "SQRT ( <Number> )",
    "example": "-- 计算平方根\nEVALUATE\n    ROW ( \"平方根\", SQRT ( 144 ) )",
    "docs": "https://dax.guide/sqrt/",
    "examples": [
      {
        "code": "-- 计算平方根\nEVALUATE\n    ROW ( \"平方根\", SQRT ( 144 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "EXP",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回自然常数e提升到指定次幂的值。",
    "params": "EXP ( <Number> )",
    "example": "-- 计算 e 的 x 次方\nEVALUATE\n    ROW ( \"指数\", EXP ( 1 ) )",
    "docs": "https://dax.guide/exp/",
    "examples": [
      {
        "code": "-- 计算 e 的 x 次方\nEVALUATE\n    ROW ( \"指数\", EXP ( 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LN",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数值的自然对数（以e为底）。",
    "params": "LN ( <Number> )",
    "example": "-- 计算自然对数\nEVALUATE\n    ROW ( \"对数\", LN ( 2.71828 ) )",
    "docs": "https://dax.guide/ln/",
    "examples": [
      {
        "code": "-- 计算自然对数\nEVALUATE\n    ROW ( \"对数\", LN ( 2.71828 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LOG",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回以指定底数为基的对数结果。",
    "params": "LOG ( <Number> [, <Base>] )",
    "example": "-- 计算以 10 为底的对数\nEVALUATE\n    ROW ( \"对数\", LOG ( 1000, 10 ) )",
    "docs": "https://dax.guide/log/",
    "examples": [
      {
        "code": "-- 计算以 10 为底的对数\nEVALUATE\n    ROW ( \"对数\", LOG ( 1000, 10 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LOG10",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回以10为底的常用对数结果。",
    "params": "LOG10 ( <Number> )",
    "example": "-- 计算常用对数（以 10 为底）\nEVALUATE\n    ROW ( \"对数\", LOG10 ( 1000 ) )",
    "docs": "https://dax.guide/log10/",
    "examples": [
      {
        "code": "-- 计算常用对数（以 10 为底）\nEVALUATE\n    ROW ( \"对数\", LOG10 ( 1000 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PI",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回圆周率π的近似值，约为3.14159。",
    "params": "PI ( )",
    "example": "-- 返回圆周率 π\nEVALUATE\n    ROW ( \"π\", PI () )",
    "docs": "https://dax.guide/pi/",
    "examples": [
      {
        "code": "-- 返回圆周率 π\nEVALUATE\n    ROW ( \"π\", PI () )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SIN",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回角度（按弧度计）的正弦值。",
    "params": "SIN ( <Number> )",
    "example": "-- 计算正弦值（参数为弧度）\nEVALUATE\n    ROW ( \"正弦\", SIN ( PI () / 2 ) )",
    "docs": "https://dax.guide/sin/",
    "examples": [
      {
        "code": "-- 计算正弦值（参数为弧度）\nEVALUATE\n    ROW ( \"正弦\", SIN ( PI () / 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COS",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回角度（按弧度计）的余弦值。",
    "params": "COS ( <Number> )",
    "example": "-- 计算余弦值（参数为弧度）\nEVALUATE\n    ROW ( \"余弦\", COS ( 0 ) )",
    "docs": "https://dax.guide/cos/",
    "examples": [
      {
        "code": "-- 计算余弦值（参数为弧度）\nEVALUATE\n    ROW ( \"余弦\", COS ( 0 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TAN",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回角度（按弧度计）的正切值。",
    "params": "TAN ( <Number> )",
    "example": "-- 计算正切值（参数为弧度）\nEVALUATE\n    ROW ( \"正切\", TAN ( PI () / 4 ) )",
    "docs": "https://dax.guide/tan/",
    "examples": [
      {
        "code": "-- 计算正切值（参数为弧度）\nEVALUATE\n    ROW ( \"正切\", TAN ( PI () / 4 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CURRENCY",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "将给定数值转换为货币（Currency）类型。",
    "params": "CURRENCY ( <Value> )",
    "example": "-- 将数值转换为货币类型\nEVALUATE\n    ROW ( \"金额\", CURRENCY ( 99.99 ) )",
    "docs": "https://dax.guide/currency/",
    "examples": [
      {
        "code": "-- 将数值转换为货币类型\nEVALUATE\n    ROW ( \"金额\", CURRENCY ( 99.99 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FIXED",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "将数值格式化为带千分位和固定小数位的文本。",
    "params": "FIXED ( <Number> [, <Decimals>] [, <NoCommas>] )",
    "example": "-- 将数值格式化为固定小数位的文本\nEVALUATE\n    ROW ( \"文本\", FIXED ( 1234.567, 2 ) )",
    "docs": "https://dax.guide/fixed/",
    "examples": [
      {
        "code": "-- 将数值格式化为固定小数位的文本\nEVALUATE\n    ROW ( \"文本\", FIXED ( 1234.567, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "GCD",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回两个或多个整数的最大公约数。",
    "params": "GCD ( <Number1>, <Number2> )",
    "example": "-- 计算两数的最大公约数\nEVALUATE\n    ROW ( \"最大公约数\", GCD ( 12, 18 ) )",
    "docs": "https://dax.guide/gcd/",
    "examples": [
      {
        "code": "-- 计算两数的最大公约数\nEVALUATE\n    ROW ( \"最大公约数\", GCD ( 12, 18 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LCM",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回两个或多个整数的最小公倍数。",
    "params": "LCM ( <Number1>, <Number2> )",
    "example": "-- 计算两数的最小公倍数\nEVALUATE\n    ROW ( \"最小公倍数\", LCM ( 12, 18 ) )",
    "docs": "https://dax.guide/lcm/",
    "examples": [
      {
        "code": "-- 计算两数的最小公倍数\nEVALUATE\n    ROW ( \"最小公倍数\", LCM ( 12, 18 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "BITAND",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "对两个整数逐位执行按位与运算。",
    "params": "BITAND ( <Number1>, <Number2> )",
    "example": "-- 对两数做按位与\nEVALUATE\n    ROW ( \"位与\", BITAND ( 5, 3 ) )",
    "docs": "https://dax.guide/bitand/",
    "examples": [
      {
        "code": "-- 对两数做按位与\nEVALUATE\n    ROW ( \"位与\", BITAND ( 5, 3 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "BITOR",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "对两个整数逐位执行按位或运算。",
    "params": "BITOR ( <Number1>, <Number2> )",
    "example": "-- 对两数做按位或\nEVALUATE\n    ROW ( \"位或\", BITOR ( 5, 3 ) )",
    "docs": "https://dax.guide/bitor/",
    "examples": [
      {
        "code": "-- 对两数做按位或\nEVALUATE\n    ROW ( \"位或\", BITOR ( 5, 3 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "BITXOR",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "对两个整数逐位执行按位异或运算。",
    "params": "BITXOR ( <Number1>, <Number2> )",
    "example": "-- 对两数做按位异或\nEVALUATE\n    ROW ( \"位异或\", BITXOR ( 5, 3 ) )",
    "docs": "https://dax.guide/bitxor/",
    "examples": [
      {
        "code": "-- 对两数做按位异或\nEVALUATE\n    ROW ( \"位异或\", BITXOR ( 5, 3 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "BITNOT",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "对整数的每一个二进制位执行取反运算。",
    "params": "BITNOT(<value>)",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/bitnot-function-dax"
  },
  {
    "name": "BITLSHIFT",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "将整数按位向左移动指定的位数。",
    "params": "BITLSHIFT ( <Number>, <ShiftAmount> )",
    "example": "-- 将数值按位左移 2 位\nEVALUATE\n    ROW ( \"左移\", BITLSHIFT ( 1, 2 ) )",
    "docs": "https://dax.guide/bitlshift/",
    "examples": [
      {
        "code": "-- 将数值按位左移 2 位\nEVALUATE\n    ROW ( \"左移\", BITLSHIFT ( 1, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "BITRSHIFT",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "将整数按位向右移动指定的位数。",
    "params": "BITRSHIFT ( <Number>, <ShiftAmount> )",
    "example": "-- 将数值按位右移 1 位\nEVALUATE\n    ROW ( \"右移\", BITRSHIFT ( 4, 1 ) )",
    "docs": "https://dax.guide/bitrshift/",
    "examples": [
      {
        "code": "-- 将数值按位右移 1 位\nEVALUATE\n    ROW ( \"右移\", BITRSHIFT ( 4, 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NORM.S.DIST",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回标准正态分布的累积概率或概率密度。",
    "params": "NORM.S.DIST ( <Z>, <Cumulative> )",
    "example": "-- 计算标准正态分布在 z=1 处的累积概率\nEVALUATE\n    ROW ( \"概率\", NORM.S.DIST ( 1, TRUE ) )",
    "docs": "https://dax.guide/norm-s-dist/",
    "examples": [
      {
        "code": "-- 计算标准正态分布在 z=1 处的累积概率\nEVALUATE\n    ROW ( \"概率\", NORM.S.DIST ( 1, TRUE ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NORM.S.INV",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回标准正态分布在给定概率下的反函数值。",
    "params": "NORM.S.INV ( <Probability> )",
    "example": "-- 求标准正态分布的 0.95 分位数\nEVALUATE\n    ROW ( \"分位\", NORM.S.INV ( 0.95 ) )",
    "docs": "https://dax.guide/norm-s-inv/",
    "examples": [
      {
        "code": "-- 求标准正态分布的 0.95 分位数\nEVALUATE\n    ROW ( \"分位\", NORM.S.INV ( 0.95 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NORM.DIST",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回指定均值和标准差的正态分布值。",
    "params": "NORM.DIST ( <X>, <Mean>, <Standard_dev>, <Cumulative> )",
    "example": "-- 计算给定均值与标准差的正态分布概率\nEVALUATE\n    ROW ( \"概率\", NORM.DIST ( 100, 90, 10, TRUE ) )",
    "docs": "https://dax.guide/norm-dist/",
    "examples": [
      {
        "code": "-- 计算给定均值与标准差的正态分布概率\nEVALUATE\n    ROW ( \"概率\", NORM.DIST ( 100, 90, 10, TRUE ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NORM.INV",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回指定正态分布在给定概率下的反函数值。",
    "params": "NORM.INV ( <Probability>, <Mean>, <Standard_dev> )",
    "example": "-- 求指定均值与标准差的正态分布分位数\nEVALUATE\n    ROW ( \"分位\", NORM.INV ( 0.95, 90, 10 ) )",
    "docs": "https://dax.guide/norm-inv/",
    "examples": [
      {
        "code": "-- 求指定均值与标准差的正态分布分位数\nEVALUATE\n    ROW ( \"分位\", NORM.INV ( 0.95, 90, 10 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "POISSON.DIST",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回泊松分布在某处的取值概率或累积概率。",
    "params": "POISSON.DIST ( <X>, <Mean>, <Cumulative> )",
    "example": "-- 计算泊松分布在 x=3、均值=2 处的概率\nEVALUATE\n    ROW ( \"概率\", POISSON.DIST ( 3, 2, FALSE ) )",
    "docs": "https://dax.guide/poisson-dist/",
    "examples": [
      {
        "code": "-- 计算泊松分布在 x=3、均值=2 处的概率\nEVALUATE\n    ROW ( \"概率\", POISSON.DIST ( 3, 2, FALSE ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CONCATENATE",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "将两个文本拼接合并成一个文本。",
    "params": "CONCATENATE ( <Text1>, <Text2> )",
    "example": "-- 拼接两段文本\nEVALUATE\n    ROW ( \"拼接\", CONCATENATE ( \"销售\", \"报告\" ) )",
    "docs": "https://dax.guide/concatenate/",
    "examples": [
      {
        "code": "-- 拼接两段文本\nEVALUATE\n    ROW ( \"拼接\", CONCATENATE ( \"销售\", \"报告\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CONCATENATEX",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "将表中每行某表达式的结果按分隔符拼接为文本。",
    "params": "CONCATENATEX ( <Table>, <Expression> [, <Delimiter>] [, <OrderBy_Expression> [, [<Order>] [, <OrderBy_Expression> [, [<Order>] [, … ] ] ] ] ] )",
    "example": "-- 将产品名用逗号连接成一段文本\nDEFINE\n    TABLE Product =\n        DATATABLE ( \"ProductName\", STRING, { { \"手机\" }, { \"电脑\" }, { \"耳机\" } } )\nEVALUATE\n    ROW ( \"列表\", CONCATENATEX ( Product, Product[ProductName], \", \" ) )",
    "docs": "https://dax.guide/concatenatex/",
    "examples": [
      {
        "code": "-- 将产品名用逗号连接成一段文本\nDEFINE\n    TABLE Product =\n        DATATABLE ( \"ProductName\", STRING, { { \"手机\" }, { \"电脑\" }, { \"耳机\" } } )\nEVALUATE\n    ROW ( \"列表\", CONCATENATEX ( Product, Product[ProductName], \", \" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COMBINEVALUES",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "用分隔符将多个文本列拼接，便于生成复合键值。",
    "params": "COMBINEVALUES ( <Delimiter>, <Expression1>, <Expression2> [, <Expression2> [, … ] ] )",
    "example": "-- 用分隔符组合类别与名称\nEVALUATE\n    ROW ( \"组合\", COMBINEVALUES ( \"-\", \"手机\", \"旗舰\" ) )",
    "docs": "https://dax.guide/combinevalues/",
    "examples": [
      {
        "code": "-- 用分隔符组合类别与名称\nEVALUATE\n    ROW ( \"组合\", COMBINEVALUES ( \"-\", \"手机\", \"旗舰\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LEFT",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "返回文本从左侧起指定长度的子串。",
    "params": "LEFT ( <Text> [, <NumberOfCharacters>] )",
    "example": "-- 取文本左侧的 2 个字符\nEVALUATE\n    ROW ( \"左截取\", LEFT ( \"智能手机\", 2 ) )",
    "docs": "https://dax.guide/left/",
    "examples": [
      {
        "code": "-- 取文本左侧的 2 个字符\nEVALUATE\n    ROW ( \"左截取\", LEFT ( \"智能手机\", 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "RIGHT",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "返回文本从右侧起指定长度的子串。",
    "params": "RIGHT ( <Text> [, <NumberOfCharacters>] )",
    "example": "-- 取文本右侧的 2 个字符\nEVALUATE\n    ROW ( \"右截取\", RIGHT ( \"智能手机\", 2 ) )",
    "docs": "https://dax.guide/right/",
    "examples": [
      {
        "code": "-- 取文本右侧的 2 个字符\nEVALUATE\n    ROW ( \"右截取\", RIGHT ( \"智能手机\", 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MID",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "返回文本从指定位置起、指定长度的子串。",
    "params": "MID ( <Text>, <StartPosition>, <NumberOfCharacters> )",
    "example": "-- 从位置 2 起取 2 个字符\nEVALUATE\n    ROW ( \"中段\", MID ( \"智能手机\", 2, 2 ) )",
    "docs": "https://dax.guide/mid/",
    "examples": [
      {
        "code": "-- 从位置 2 起取 2 个字符\nEVALUATE\n    ROW ( \"中段\", MID ( \"智能手机\", 2, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LEN",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "返回文本字符串中包含的字符个数。",
    "params": "LEN ( <Text> )",
    "example": "-- 返回文本的字符长度\nEVALUATE\n    ROW ( \"长度\", LEN ( \"智能手机\" ) )",
    "docs": "https://dax.guide/len/",
    "examples": [
      {
        "code": "-- 返回文本的字符长度\nEVALUATE\n    ROW ( \"长度\", LEN ( \"智能手机\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LOWER",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "将文本字符串中的字母全部转换为小写。",
    "params": "LOWER ( <Text> )",
    "example": "-- 将文本转换为小写\nEVALUATE\n    ROW ( \"小写\", LOWER ( \"ABC\" ) )",
    "docs": "https://dax.guide/lower/",
    "examples": [
      {
        "code": "-- 将文本转换为小写\nEVALUATE\n    ROW ( \"小写\", LOWER ( \"ABC\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "UPPER",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "将文本字符串中的字母全部转换为大写。",
    "params": "UPPER ( <Text> )",
    "example": "-- 将文本转换为大写\nEVALUATE\n    ROW ( \"大写\", UPPER ( \"abc\" ) )",
    "docs": "https://dax.guide/upper/",
    "examples": [
      {
        "code": "-- 将文本转换为大写\nEVALUATE\n    ROW ( \"大写\", UPPER ( \"abc\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TRIM",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "去除文本首尾空格，并将中间连续空格合并为一个。",
    "params": "TRIM ( <Text> )",
    "example": "-- 去除文本首尾及词间多余空格\nEVALUATE\n    ROW ( \"清理\", TRIM ( \"  a  b  \" ) )",
    "docs": "https://dax.guide/trim/",
    "examples": [
      {
        "code": "-- 去除文本首尾及词间多余空格\nEVALUATE\n    ROW ( \"清理\", TRIM ( \"  a  b  \" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SUBSTITUTE",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "将文本中指定旧子串替换为新子串，可指定第几次出现。",
    "params": "SUBSTITUTE ( <Text>, <OldText>, <NewText> [, <InstanceNumber>] )",
    "example": "-- 将文本中的“旧”全部替换为“新”\nEVALUATE\n    ROW ( \"替换\", SUBSTITUTE ( \"旧旧\", \"旧\", \"新\" ) )",
    "docs": "https://dax.guide/substitute/",
    "examples": [
      {
        "code": "-- 将文本中的“旧”全部替换为“新”\nEVALUATE\n    ROW ( \"替换\", SUBSTITUTE ( \"旧旧\", \"旧\", \"新\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "REPLACE",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "按起始位置和长度替换文本中的一段内容。",
    "params": "REPLACE ( <OldText>, <StartPosition>, <NumberOfCharacters>, <NewText> )",
    "example": "-- 从位置 1 起替换 2 个字符\nEVALUATE\n    ROW ( \"替换\", REPLACE ( \"智能手机\", 1, 2, \"功能\" ) )",
    "docs": "https://dax.guide/replace/",
    "examples": [
      {
        "code": "-- 从位置 1 起替换 2 个字符\nEVALUATE\n    ROW ( \"替换\", REPLACE ( \"智能手机\", 1, 2, \"功能\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SEARCH",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "查找子串在文本中的位置，不区分大小写且支持通配符。",
    "params": "SEARCH ( <FindText>, <WithinText> [, <StartPosition>] [, <NotFoundValue>] )",
    "example": "-- 不区分大小写查找“手机”的起始位置\nEVALUATE\n    ROW ( \"位置\", SEARCH ( \"手机\", \"智能手机\" ) )",
    "docs": "https://dax.guide/search/",
    "examples": [
      {
        "code": "-- 不区分大小写查找“手机”的起始位置\nEVALUATE\n    ROW ( \"位置\", SEARCH ( \"手机\", \"智能手机\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FIND",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "查找子串在文本中的位置，区分大小写且不支持通配符。",
    "params": "FIND ( <FindText>, <WithinText> [, <StartPosition>] [, <NotFoundValue>] )",
    "example": "-- 区分大小写查找“Pro”的起始位置\nEVALUATE\n    ROW ( \"位置\", FIND ( \"Pro\", \"IPhone Pro\" ) )",
    "docs": "https://dax.guide/find/",
    "examples": [
      {
        "code": "-- 区分大小写查找“Pro”的起始位置\nEVALUATE\n    ROW ( \"位置\", FIND ( \"Pro\", \"IPhone Pro\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "EXACT",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "判断两段文本是否完全相同，区分大小写。",
    "params": "EXACT ( <Text1>, <Text2> )",
    "example": "-- 区分大小写判断两段文本是否完全相同\nEVALUATE\n    ROW ( \"相同\", EXACT ( \"abc\", \"ABC\" ) )",
    "docs": "https://dax.guide/exact/",
    "examples": [
      {
        "code": "-- 区分大小写判断两段文本是否完全相同\nEVALUATE\n    ROW ( \"相同\", EXACT ( \"abc\", \"ABC\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "VALUE",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "将表示数字的文本转换为对应的数值。",
    "params": "VALUE ( <Text> )",
    "example": "-- 将数字文本转换为数值\nEVALUATE\n    ROW ( \"数值\", VALUE ( \"123.45\" ) )",
    "docs": "https://dax.guide/value/",
    "examples": [
      {
        "code": "-- 将数字文本转换为数值\nEVALUATE\n    ROW ( \"数值\", VALUE ( \"123.45\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TEXT",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "按格式代码将值转换为文本形式。",
    "params": "TEXT(<value>, <format>)",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/text-function-dax"
  },
  {
    "name": "REPT",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "将指定的文本按给定次数重复拼接。",
    "params": "REPT ( <Text>, <NumberOfTimes> )",
    "example": "-- 将文本重复指定次数\nEVALUATE\n    ROW ( \"重复\", REPT ( \"*\", 3 ) )",
    "docs": "https://dax.guide/rept/",
    "examples": [
      {
        "code": "-- 将文本重复指定次数\nEVALUATE\n    ROW ( \"重复\", REPT ( \"*\", 3 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "UNICHAR",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "返回指定Unicode码位对应的字符。",
    "params": "UNICHAR ( <Number> )",
    "example": "-- 返回给定 Unicode 码位对应的字符\nEVALUATE\n    ROW ( \"字符\", UNICHAR ( 9733 ) )",
    "docs": "https://dax.guide/unichar/",
    "examples": [
      {
        "code": "-- 返回给定 Unicode 码位对应的字符\nEVALUATE\n    ROW ( \"字符\", UNICHAR ( 9733 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "UNICODE",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "返回文本首字符的Unicode码位数值。",
    "params": "UNICODE ( <Text> )",
    "example": "-- 返回首字符的 Unicode 码位\nEVALUATE\n    ROW ( \"码位\", UNICODE ( \"★\" ) )",
    "docs": "https://dax.guide/unicode/",
    "examples": [
      {
        "code": "-- 返回首字符的 Unicode 码位\nEVALUATE\n    ROW ( \"码位\", UNICODE ( \"★\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SUBSTITUTEWITHINDEX",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "用映射表把文本替换为对应的索引编号。",
    "params": "SUBSTITUTEWITHINDEX ( <Table>, <Name>, <SemiJoinIndexTable>, <Expression> [, [<Order>] [, <Expression> [, [<Order>] [, … ] ] ] ] )",
    "example": "-- 依据索引表把分组键替换为序号\n-- SUBSTITUTEWITHINDEX ( 表, \"序号\", 索引表, 表达式 )\nEVALUATE\n    ROW ( \"说明\", \"用于对分组键做索引映射\" )",
    "docs": "https://dax.guide/substitutewithindex/",
    "examples": [
      {
        "code": "-- 依据索引表把分组键替换为序号\n-- SUBSTITUTEWITHINDEX ( 表, \"序号\", 索引表, 表达式 )\nEVALUATE\n    ROW ( \"说明\", \"用于对分组键做索引映射\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PV",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回一系列等额现金流按折现率计算的现值。",
    "params": "PV ( <Rate>, <Nper>, <Pmt> [, <Fv>] [, <Type>] )",
    "example": "",
    "docs": "https://dax.guide/pv/"
  },
  {
    "name": "FV",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回一系列等额现金流在期末的未来值。",
    "params": "FV ( <Rate>, <Nper>, <Pmt> [, <Pv>] [, <Type>] )",
    "example": "",
    "docs": "https://dax.guide/fv/"
  },
  {
    "name": "NPV",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回按固定折现率计算的一组现金流的净现值。",
    "params": "NPV(<rate>, <value>[, ...])",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/npv-function-dax"
  },
  {
    "name": "XNPV",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "按各现金流对应的具体日期计算其净现值。",
    "params": "XNPV ( <Table>, <Values>, <Dates>, <Rate> )",
    "example": "",
    "docs": "https://dax.guide/xnpv/"
  },
  {
    "name": "PMT",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回在固定利率下每期等额偿付的金额。",
    "params": "PMT ( <Rate>, <Nper>, <Pv> [, <Fv>] [, <Type>] )",
    "example": "",
    "docs": "https://dax.guide/pmt/"
  },
  {
    "name": "RATE",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回在固定现金流下年金每期对应的利率。",
    "params": "RATE ( <Nper>, <Pmt>, <Pv> [, <Fv>] [, <Type>] [, <Guess>] )",
    "example": "",
    "docs": "https://dax.guide/rate/"
  },
  {
    "name": "SLN",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回资产在直线法折旧下每期的折旧额。",
    "params": "SLN ( <Cost>, <Salvage>, <Life> )",
    "example": "",
    "docs": "https://dax.guide/sln/"
  },
  {
    "name": "SYD",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回资产在年数总和法下指定期间的折旧额。",
    "params": "SYD ( <Cost>, <Salvage>, <Life>, <Per> )",
    "example": "",
    "docs": "https://dax.guide/syd/"
  },
  {
    "name": "EVALUATE",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "DAX查询关键字，用于指定要返回结果的表表达式。",
    "params": "EVALUATE <table>",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/evaluate-function-dax"
  },
  {
    "name": "DEFINE",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "DAX查询关键字，用于在查询中定义度量值、变量等。",
    "params": "DEFINE MEASURE ... VAR ...",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/define-function-dax"
  },
  {
    "name": "MEASURE",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "在DEFINE中定义只在本查询内使用的临时度量值。",
    "params": "MEASURE <name> = <expression>",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/measure-function-dax"
  },
  {
    "name": "VAR",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "定义可复用的变量并为其赋予一个表达式。",
    "params": "VAR <name> = <expression>",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/var-function-dax"
  },
  {
    "name": "RETURN",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "与VAR配合使用，返回表达式的最终计算结果。",
    "params": "RETURN <expression>",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/return-function-dax"
  },
  {
    "name": "ORDER BY",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "DAX查询关键字，指定结果集的排序依据与方向。",
    "params": "ORDERBY ( [<OrderBy_Expression> [, [<OrderBy_Direction>] [, <OrderBy_Expression> [, [<OrderBy_Direction>] [, … ] ] ] ] ] )",
    "example": "",
    "docs": "https://dax.guide/orderby/"
  },
  {
    "name": "START AT",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "跟在ORDER BY之后，指定排序起始值以实现分页。",
    "params": "START AT <value>",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/start-at-function-dax"
  },
  {
    "name": "ASC",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "指定排序为升序，即由小到大排列。",
    "params": "ASC",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/asc-function-dax"
  },
  {
    "name": "DESC",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "指定排序为降序，即由大到小排列。",
    "params": "DESC",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/desc-function-dax"
  },
  {
    "name": "SELECT",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "DAX查询关键字，用于声明结果中可见的列。",
    "params": "SELECT ... FROM $System...",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/select-function-dax"
  },
  {
    "name": "FROM",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "DAX查询关键字，表示数据来源的表。",
    "params": "FROM <source>",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/from-function-dax"
  },
  {
    "name": "WHERE",
    "category": "Query",
    "group": "其他函数",
    "isNew": false,
    "description": "DAX查询关键字，用于按条件筛选行。",
    "params": "WHERE <condition>",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/where-function-dax"
  },
  {
    "name": "TOCOL",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": true,
    "description": "将表的一列或多列合并拉平为单列（部分引擎支持）。",
    "params": "TOCOL ( <array> [, <ignore>] [, <scan_by_column>] )",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/tocol-function-dax"
  },
  {
    "name": "TOROW",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": true,
    "description": "将单行表的各列展开为单独的一行列（部分引擎支持）。",
    "params": "TOROW ( <array> [, <ignore>] [, <scan_by_column>] )",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/torow-function-dax"
  },
  {
    "name": "RANK",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": true,
    "description": "在窗口函数中按指定排序为当前行计算排名。",
    "params": "RANK ( [<Ties>] [, <Relation>] [, <OrderBy>] [, <Blanks>] [, <PartitionBy>] [, <MatchBy>] [, <Reset>] )",
    "example": "-- RANK 是新式窗口排名函数，需配合 ORDERBY 使用\n-- 例：ADDCOLUMNS ( 表, \"排名\", RANK ( DENSE, ORDERBY ( [度量], DESC ) ) )\nEVALUATE\n    ROW ( \"说明\", \"按 ORDERBY 指定的顺序为行排名\" )",
    "docs": "https://dax.guide/rank/",
    "examples": [
      {
        "code": "-- RANK 是新式窗口排名函数，需配合 ORDERBY 使用\n-- 例：ADDCOLUMNS ( 表, \"排名\", RANK ( DENSE, ORDERBY ( [度量], DESC ) ) )\nEVALUATE\n    ROW ( \"说明\", \"按 ORDERBY 指定的顺序为行排名\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ROWNUMBER",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": true,
    "description": "在窗口函数中为当前行按排序返回连续的行号。",
    "params": "ROWNUMBER ( [<Relation>] [, <OrderBy>] [, <Blanks>] [, <PartitionBy>] [, <MatchBy>] [, <Reset>] )",
    "example": "",
    "docs": "https://dax.guide/rownumber/"
  },
  {
    "name": "COLUMNSTATISTICS",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": true,
    "description": "返回数据模型中各列的统计信息（基数、最小/最大、空值数等），用于诊断数据分布。",
    "params": "COLUMNSTATISTICS ( )",
    "example": "-- 返回模型中各列的统计信息（行数、空值数等）\nEVALUATE\n    COLUMNSTATISTICS ( )",
    "docs": "https://dax.guide/columnstatistics/",
    "examples": [
      {
        "code": "-- 返回模型中各列的统计信息（行数、空值数等）\nEVALUATE\n    COLUMNSTATISTICS ( )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FIELDVALUE",
    "category": "Other",
    "group": "其他函数",
    "isNew": true,
    "description": "在字段参数上下文中返回当前所选字段对应的值或表达式结果。",
    "params": "FIELDVALUE ( <field_parameter_column> [, <default>] )",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/fieldvalue-function-dax"
  },
  {
    "name": "FIELDNAME",
    "category": "Other",
    "group": "其他函数",
    "isNew": true,
    "description": "返回字段参数中当前选定字段的名称。",
    "params": "FIELDNAME ( <field_parameter_column> [, <default>] )",
    "example": "",
    "docs": "https://learn.microsoft.com/zh-cn/dax/fieldname-function-dax"
  },
  {
    "name": "KEYWORDMATCH",
    "category": "Other",
    "group": "其他函数",
    "isNew": true,
    "description": "判断某字段是否匹配给定的搜索关键词，常用于字段参数的搜索筛选。",
    "params": "KEYWORDMATCH ( <MatchExpression>, <Text> )",
    "example": "",
    "docs": "https://dax.guide/keywordmatch/"
  },
  {
    "name": "INFO.TABLES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": true,
    "description": "返回模型中所有表及其属性（表名、所属架构等）的明细行集。",
    "params": "INFO.TABLES ( )",
    "example": "-- 返回模型中所有表及其属性（表名、所属架构等）\nEVALUATE\n    INFO.TABLES()",
    "docs": "https://learn.microsoft.com/zh-cn/dax/info-tables-function-dax",
    "examples": [
      {
        "code": "-- 返回模型中所有表及其属性（表名、所属架构等）\nEVALUATE\n    INFO.TABLES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.COLUMNS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": true,
    "description": "返回模型中所有列及其属性（数据类型、来源列等）的明细。",
    "params": "INFO.COLUMNS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中所有列及其属性（数据类型、来源列等）\nEVALUATE\n    INFO.COLUMNS()",
    "docs": "https://dax.guide/info-columns/",
    "examples": [
      {
        "code": "-- 返回模型中所有列及其属性（数据类型、来源列等）\nEVALUATE\n    INFO.COLUMNS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.RELATIONSHIPS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": true,
    "description": "返回模型中所有关系（两端表、基数、是否激活）的明细。",
    "params": "INFO.RELATIONSHIPS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中所有关系（两端表、基数、是否激活）\nEVALUATE\n    INFO.RELATIONSHIPS()",
    "docs": "https://dax.guide/info-relationships/",
    "examples": [
      {
        "code": "-- 返回模型中所有关系（两端表、基数、是否激活）\nEVALUATE\n    INFO.RELATIONSHIPS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.MEASURES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": true,
    "description": "返回模型中所有度量值（表达式、显示文件夹等）的明细。",
    "params": "INFO.MEASURES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中所有度量值（表达式、显示文件夹等）\nEVALUATE\n    INFO.MEASURES()",
    "docs": "https://dax.guide/info-measures/",
    "examples": [
      {
        "code": "-- 返回模型中所有度量值（表达式、显示文件夹等）\nEVALUATE\n    INFO.MEASURES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.PARTITIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": true,
    "description": "返回模型中所有分区（来源查询、刷新方式）的明细。",
    "params": "INFO.PARTITIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中所有分区（来源查询、刷新方式）\nEVALUATE\n    INFO.PARTITIONS()",
    "docs": "https://dax.guide/info-partitions/",
    "examples": [
      {
        "code": "-- 返回模型中所有分区（来源查询、刷新方式）\nEVALUATE\n    INFO.PARTITIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "ACCRINT",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算定期付息证券从发行日到结算日之间应计的利息。",
    "params": "ACCRINT ( <Issue>, <First_interest>, <Settlement>, <Rate>, <Par>, <Frequency> [, <Basis>] [, <Calc_method>] )",
    "example": "",
    "docs": "https://dax.guide/accrint/"
  },
  {
    "name": "ACCRINTM",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算到期日一次性付息证券的应计利息。",
    "params": "ACCRINTM ( <Issue>, <Maturity>, <Rate>, <Par> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/accrintm/"
  },
  {
    "name": "ACOS",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的反余弦值，结果以弧度表示。",
    "params": "ACOS ( <Number> )",
    "example": "-- 计算反余弦值（结果为弧度）\nEVALUATE\n    ROW ( \"反余弦\", ACOS ( 0 ) )",
    "docs": "https://dax.guide/acos/",
    "examples": [
      {
        "code": "-- 计算反余弦值（结果为弧度）\nEVALUATE\n    ROW ( \"反余弦\", ACOS ( 0 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ACOSH",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的反双曲余弦值。",
    "params": "ACOSH ( <Number> )",
    "example": "-- 计算反双曲余弦值\nEVALUATE\n    ROW ( \"反双曲余弦\", ACOSH ( 1 ) )",
    "docs": "https://dax.guide/acosh/",
    "examples": [
      {
        "code": "-- 计算反双曲余弦值\nEVALUATE\n    ROW ( \"反双曲余弦\", ACOSH ( 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ACOT",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的主值反余切值，结果以弧度表示。",
    "params": "ACOT ( <Number> )",
    "example": "-- 计算反余切值\nEVALUATE\n    ROW ( \"反余切\", ACOT ( 1 ) )",
    "docs": "https://dax.guide/acot/",
    "examples": [
      {
        "code": "-- 计算反余切值\nEVALUATE\n    ROW ( \"反余切\", ACOT ( 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ACOTH",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的反双曲余切值。",
    "params": "ACOTH ( <Number> )",
    "example": "-- 计算反双曲余切值\nEVALUATE\n    ROW ( \"反双曲余切\", ACOTH ( 2 ) )",
    "docs": "https://dax.guide/acoth/",
    "examples": [
      {
        "code": "-- 计算反双曲余切值\nEVALUATE\n    ROW ( \"反双曲余切\", ACOTH ( 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ADDMISSINGITEMS",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "在汇总结果中把因外部筛选而缺失的组合以空值形式补回。",
    "params": "ADDMISSINGITEMS ( [<ShowAll_ColumnName> [, <ShowAll_ColumnName> [, … ] ] ], <Table> [, <GroupBy_ColumnName> [, [<FilterTable>] [, <GroupBy_ColumnName> [, [<FilterTable>] [, … ] ] ] ] ] ] )",
    "example": "-- 在分组汇总中保留没有数据的组合项\n-- ADDMISSINGITEMS ( 分组列, 表, 分组列, 筛选表 )\nEVALUATE\n    ROW ( \"说明\", \"用于 SUMMARIZECOLUMNS 中保留空组合\" )",
    "docs": "https://dax.guide/addmissingitems/",
    "examples": [
      {
        "code": "-- 在分组汇总中保留没有数据的组合项\n-- ADDMISSINGITEMS ( 分组列, 表, 分组列, 筛选表 )\nEVALUATE\n    ROW ( \"说明\", \"用于 SUMMARIZECOLUMNS 中保留空组合\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ALLCROSSFILTERED",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "移除对指定表或列的所有交叉筛选，恢复其全部数据。",
    "params": "ALLCROSSFILTERED ( <TableName> )",
    "example": "-- 忽略对 Sales 表的交叉筛选后再求和（ALLCROSSFILTERED 作为表函数清除交叉筛选）\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Cat\", STRING, \"Amount\", INTEGER, { { \"手机\", 100 }, { \"电脑\", 200 } } )\n    MEASURE Sales[总] = SUM ( Sales[Amount] )\nEVALUATE\n    ROW ( \"全部\", CALCULATE ( [总], ALLCROSSFILTERED ( Sales ) ) )",
    "docs": "https://dax.guide/allcrossfiltered/",
    "examples": [
      {
        "code": "-- 忽略对 Sales 表的交叉筛选后再求和（ALLCROSSFILTERED 作为表函数清除交叉筛选）\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Cat\", STRING, \"Amount\", INTEGER, { { \"手机\", 100 }, { \"电脑\", 200 } } )\n    MEASURE Sales[总] = SUM ( Sales[Amount] )\nEVALUATE\n    ROW ( \"全部\", CALCULATE ( [总], ALLCROSSFILTERED ( Sales ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ALLSELECTEDAPPLY",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "在回调上下文中应用当前 ALLSELECTED 的筛选状态。",
    "params": "ALLSELECTEDAPPLY ( <TableExpression> )",
    "example": "",
    "docs": "https://dax.guide/allselectedapply/"
  },
  {
    "name": "ALLSELECTEDREMOVE",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "在回调上下文中移除 ALLSELECTED 的筛选状态。",
    "params": "ALLSELECTEDREMOVE ( <TableExpression> [, <Column> [, <Column> [, …] ] ] )",
    "example": "",
    "docs": "https://dax.guide/allselectedremove/"
  },
  {
    "name": "ALWAYSAPPLY",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "指定某个筛选条件始终生效，即便被其他筛选覆盖。",
    "params": "ALWAYSAPPLY ( <TableExpression> )",
    "example": "",
    "docs": "https://dax.guide/alwaysapply/"
  },
  {
    "name": "AMORDEGRC",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "按法国直线折旧法（系数递减）计算资产每期折旧额。",
    "params": "AMORDEGRC ( <Cost>, <Date_purchased>, <First_period>, <Salvage>, <Period>, <Rate> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/amordegrc/"
  },
  {
    "name": "AMORLINC",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "按法国直线折旧法计算资产每期折旧额。",
    "params": "AMORLINC ( <Cost>, <Date_purchased>, <First_period>, <Salvage>, <Period>, <Rate> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/amorlinc/"
  },
  {
    "name": "APPROXIMATEDISTINCTCOUNT",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "以近似算法快速返回列中不重复值数量，内存占用较低。",
    "params": "APPROXIMATEDISTINCTCOUNT ( <ColumnName> )",
    "example": "-- 近似统计去重后的产品类别数（需在 Import 模式数据集中执行）\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" }, { \"手机\" } } )\nEVALUATE\n    ROW ( \"近似去重\", APPROXIMATEDISTINCTCOUNT ( Sales[Cat] ) )",
    "docs": "https://dax.guide/approximatedistinctcount/",
    "examples": [
      {
        "code": "-- 近似统计去重后的产品类别数（需在 Import 模式数据集中执行）\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" }, { \"手机\" } } )\nEVALUATE\n    ROW ( \"近似去重\", APPROXIMATEDISTINCTCOUNT ( Sales[Cat] ) )",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "ASIN",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的反正弦值，结果以弧度表示。",
    "params": "ASIN ( <Number> )",
    "example": "-- 计算反正弦值\nEVALUATE\n    ROW ( \"反正弦\", ASIN ( 1 ) )",
    "docs": "https://dax.guide/asin/",
    "examples": [
      {
        "code": "-- 计算反正弦值\nEVALUATE\n    ROW ( \"反正弦\", ASIN ( 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ASINH",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的反双曲正弦值。",
    "params": "ASINH ( <Number> )",
    "example": "-- 计算反双曲正弦值\nEVALUATE\n    ROW ( \"反双曲正弦\", ASINH ( 1 ) )",
    "docs": "https://dax.guide/asinh/",
    "examples": [
      {
        "code": "-- 计算反双曲正弦值\nEVALUATE\n    ROW ( \"反双曲正弦\", ASINH ( 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ATAN",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的反正切值，结果以弧度表示。",
    "params": "ATAN ( <Number> )",
    "example": "-- 计算反正切值\nEVALUATE\n    ROW ( \"反正切\", ATAN ( 1 ) )",
    "docs": "https://dax.guide/atan/",
    "examples": [
      {
        "code": "-- 计算反正切值\nEVALUATE\n    ROW ( \"反正切\", ATAN ( 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ATANH",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的反双曲正切值。",
    "params": "ATANH ( <Number> )",
    "example": "-- 计算反双曲正切值\nEVALUATE\n    ROW ( \"反双曲正切\", ATANH ( 0.5 ) )",
    "docs": "https://dax.guide/atanh/",
    "examples": [
      {
        "code": "-- 计算反双曲正切值\nEVALUATE\n    ROW ( \"反双曲正切\", ATANH ( 0.5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "BETA.DIST",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回 β 分布的累积概率或概率密度。",
    "params": "BETA.DIST ( <X>, <Alpha>, <Beta>, <Cumulative> [, <A>] [, <B>] )",
    "example": "-- 计算 Beta 分布在 x=0.5 处的概率密度\nEVALUATE\n    ROW ( \"概率\", BETA.DIST ( 0.5, 2, 3, FALSE ) )",
    "docs": "https://dax.guide/beta-dist/",
    "examples": [
      {
        "code": "-- 计算 Beta 分布在 x=0.5 处的概率密度\nEVALUATE\n    ROW ( \"概率\", BETA.DIST ( 0.5, 2, 3, FALSE ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "BETA.INV",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回 β 分布累积概率等于指定值时的反函数值。",
    "params": "BETA.INV ( <Probability>, <Alpha>, <Beta> [, <A>] [, <B>] )",
    "example": "-- 求 Beta 分布的 0.5 分位数\nEVALUATE\n    ROW ( \"分位\", BETA.INV ( 0.5, 2, 3 ) )",
    "docs": "https://dax.guide/beta-inv/",
    "examples": [
      {
        "code": "-- 求 Beta 分布的 0.5 分位数\nEVALUATE\n    ROW ( \"分位\", BETA.INV ( 0.5, 2, 3 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CALENDAR",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回由起止日期生成的连续日期表。",
    "params": "CALENDAR ( <StartDate>, <EndDate> )",
    "example": "-- 生成 2024 全年的日期表\nEVALUATE\n    CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) )",
    "docs": "https://dax.guide/calendar/",
    "examples": [
      {
        "code": "-- 生成 2024 全年的日期表\nEVALUATE\n    CALENDAR ( DATE ( 2024, 1, 1 ), DATE ( 2024, 12, 31 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CALENDARAUTO",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "依据模型中日期列范围自动生成一张连续日期表。",
    "params": "CALENDARAUTO ( [<FiscalYearEndMonth>] )",
    "example": "-- 依据模型数据范围自动生成覆盖全部日期的日期表\nEVALUATE\n    CALENDARAUTO ( )",
    "docs": "https://dax.guide/calendarauto/",
    "examples": [
      {
        "code": "-- 依据模型数据范围自动生成覆盖全部日期的日期表\nEVALUATE\n    CALENDARAUTO ( )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CHISQ.DIST",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回卡方分布的左尾累积概率或概率密度。",
    "params": "CHISQ.DIST ( <X>, <Deg_freedom>, <Cumulative> )",
    "example": "-- 计算卡方分布在 x=3、自由度=2 处的概率密度\nEVALUATE\n    ROW ( \"概率\", CHISQ.DIST ( 3, 2, FALSE ) )",
    "docs": "https://dax.guide/chisq-dist/",
    "examples": [
      {
        "code": "-- 计算卡方分布在 x=3、自由度=2 处的概率密度\nEVALUATE\n    ROW ( \"概率\", CHISQ.DIST ( 3, 2, FALSE ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CHISQ.DIST.RT",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回卡方分布的右尾累积概率。",
    "params": "CHISQ.DIST.RT ( <X>, <Deg_freedom> )",
    "example": "-- 计算卡方分布的右尾概率\nEVALUATE\n    ROW ( \"右尾\", CHISQ.DIST.RT ( 3, 2 ) )",
    "docs": "https://dax.guide/chisq-dist-rt/",
    "examples": [
      {
        "code": "-- 计算卡方分布的右尾概率\nEVALUATE\n    ROW ( \"右尾\", CHISQ.DIST.RT ( 3, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CHISQ.INV",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回卡方分布左尾累积概率对应的反函数值。",
    "params": "CHISQ.INV ( <Probability>, <Deg_freedom> )",
    "example": "-- 求卡方分布的 0.95 分位数\nEVALUATE\n    ROW ( \"分位\", CHISQ.INV ( 0.95, 2 ) )",
    "docs": "https://dax.guide/chisq-inv/",
    "examples": [
      {
        "code": "-- 求卡方分布的 0.95 分位数\nEVALUATE\n    ROW ( \"分位\", CHISQ.INV ( 0.95, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CHISQ.INV.RT",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回卡方分布右尾累积概率对应的反函数值。",
    "params": "CHISQ.INV.RT ( <Probability>, <Deg_freedom> )",
    "example": "-- 求卡方分布右尾的 0.95 分位数\nEVALUATE\n    ROW ( \"分位\", CHISQ.INV.RT ( 0.95, 2 ) )",
    "docs": "https://dax.guide/chisq-inv-rt/",
    "examples": [
      {
        "code": "-- 求卡方分布右尾的 0.95 分位数\nEVALUATE\n    ROW ( \"分位\", CHISQ.INV.RT ( 0.95, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CLOSINGBALANCEWEEK",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回指定周最后一天的期末余额，用于周粒度时间智能。",
    "params": "CLOSINGBALANCEWEEK ( <Expression>, <Calendar> [, <Filter>] )",
    "example": "",
    "docs": "https://dax.guide/closingbalanceweek/"
  },
  {
    "name": "COLLAPSE",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "在查询结果中折叠（上卷）指定列的分组。",
    "params": "COLLAPSE ( [<Expression>] [, <Axis>] [, <Column> [, <Column> [, … ] ] ] [, <N>] )",
    "example": "",
    "docs": "https://dax.guide/collapse/"
  },
  {
    "name": "COLLAPSEALL",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "折叠查询结果中除保留列外的所有分组。",
    "params": "COLLAPSEALL ( [<Expression>], <Axis> )",
    "example": "",
    "docs": "https://dax.guide/collapseall/"
  },
  {
    "name": "COMBIN",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回从给定总数中不考虑顺序选取指定个数的组合数。",
    "params": "COMBIN ( <Number>, <Number_chosen> )",
    "example": "-- 计算从 5 个中取 2 个（不可重复）的组合数\nEVALUATE\n    ROW ( \"组合数\", COMBIN ( 5, 2 ) )",
    "docs": "https://dax.guide/combin/",
    "examples": [
      {
        "code": "-- 计算从 5 个中取 2 个（不可重复）的组合数\nEVALUATE\n    ROW ( \"组合数\", COMBIN ( 5, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COMBINA",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回允许重复选取的组合数（多重组合）。",
    "params": "COMBINA ( <Number>, <Number_chosen> )",
    "example": "-- 计算允许重复的从 5 个中取 2 个的组合数\nEVALUATE\n    ROW ( \"组合数\", COMBINA ( 5, 2 ) )",
    "docs": "https://dax.guide/combina/",
    "examples": [
      {
        "code": "-- 计算允许重复的从 5 个中取 2 个的组合数\nEVALUATE\n    ROW ( \"组合数\", COMBINA ( 5, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CONFIDENCE.NORM",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回基于正态分布的总体均值置信区间半宽。",
    "params": "CONFIDENCE.NORM ( <Alpha>, <Standard_dev>, <Size> )",
    "example": "-- 计算总体方差已知时、置信水平 95% 的置信区间半宽\nEVALUATE\n    ROW ( \"半宽\", CONFIDENCE.NORM ( 0.05, 10, 100 ) )",
    "docs": "https://dax.guide/confidence-norm/",
    "examples": [
      {
        "code": "-- 计算总体方差已知时、置信水平 95% 的置信区间半宽\nEVALUATE\n    ROW ( \"半宽\", CONFIDENCE.NORM ( 0.05, 10, 100 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CONFIDENCE.T",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回基于 t 分布的总体均值置信区间半宽。",
    "params": "CONFIDENCE.T ( <Alpha>, <Standard_dev>, <Size> )",
    "example": "-- 计算小样本（t 分布）的置信区间半宽\nEVALUATE\n    ROW ( \"半宽\", CONFIDENCE.T ( 0.05, 10, 30 ) )",
    "docs": "https://dax.guide/confidence-t/",
    "examples": [
      {
        "code": "-- 计算小样本（t 分布）的置信区间半宽\nEVALUATE\n    ROW ( \"半宽\", CONFIDENCE.T ( 0.05, 10, 30 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "CONVERT",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "将数值从一种度量单位换算为另一种度量单位。",
    "params": "CONVERT ( <Expression>, <DataType> )",
    "example": "-- 将文本“123”转换为整数类型\nEVALUATE\n    ROW ( \"转换\", CONVERT ( \"123\", INTEGER ) )",
    "docs": "https://dax.guide/convert/",
    "examples": [
      {
        "code": "-- 将文本“123”转换为整数类型\nEVALUATE\n    ROW ( \"转换\", CONVERT ( \"123\", INTEGER ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COSH",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的双曲余弦值。",
    "params": "COSH ( <Number> )",
    "example": "-- 计算双曲余弦值\nEVALUATE\n    ROW ( \"双曲余弦\", COSH ( 0 ) )",
    "docs": "https://dax.guide/cosh/",
    "examples": [
      {
        "code": "-- 计算双曲余弦值\nEVALUATE\n    ROW ( \"双曲余弦\", COSH ( 0 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COT",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的余切值，参数以弧度表示。",
    "params": "COT ( <Number> )",
    "example": "-- 计算余切值（参数为弧度）\nEVALUATE\n    ROW ( \"余切\", COT ( PI () / 4 ) )",
    "docs": "https://dax.guide/cot/",
    "examples": [
      {
        "code": "-- 计算余切值（参数为弧度）\nEVALUATE\n    ROW ( \"余切\", COT ( PI () / 4 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COTH",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数字的双曲余切值。",
    "params": "COTH ( <Number> )",
    "example": "-- 计算双曲余切值\nEVALUATE\n    ROW ( \"双曲余切\", COTH ( 1 ) )",
    "docs": "https://dax.guide/coth/",
    "examples": [
      {
        "code": "-- 计算双曲余切值\nEVALUATE\n    ROW ( \"双曲余切\", COTH ( 1 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COUNTX",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "对表每行计算表达式，并按结果非空的次数计数。",
    "params": "COUNTX ( <Table>, <Expression> )",
    "example": "-- 统计金额列中非空值的行数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { BLANK () } } )\nEVALUATE\n    ROW ( \"计数\", COUNTX ( Sales, Sales[Amount] ) )",
    "docs": "https://dax.guide/countx/",
    "examples": [
      {
        "code": "-- 统计金额列中非空值的行数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 }, { BLANK () } } )\nEVALUATE\n    ROW ( \"计数\", COUNTX ( Sales, Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "COUPDAYBS",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回从上次付息日到结算日之间的天数。",
    "params": "COUPDAYBS ( <Settlement>, <Maturity>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/coupdaybs/"
  },
  {
    "name": "COUPDAYS",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回结算日所在付息期的天数。",
    "params": "COUPDAYS ( <Settlement>, <Maturity>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/coupdays/"
  },
  {
    "name": "COUPDAYSNC",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回从结算日到下次付息日之间的天数。",
    "params": "COUPDAYSNC ( <Settlement>, <Maturity>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/coupdaysnc/"
  },
  {
    "name": "COUPNCD",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回结算日之后的下一个付息日。",
    "params": "COUPNCD ( <Settlement>, <Maturity>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/coupncd/"
  },
  {
    "name": "COUPNUM",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回从结算日到到期日之间的付息次数。",
    "params": "COUPNUM ( <Settlement>, <Maturity>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/coupnum/"
  },
  {
    "name": "COUPPCD",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回结算日之前的上一个付息日。",
    "params": "COUPPCD ( <Settlement>, <Maturity>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/couppcd/"
  },
  {
    "name": "CUMIPMT",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算贷款在指定期间范围内累计偿还的利息。",
    "params": "CUMIPMT ( <Rate>, <Nper>, <Pv>, <Start_period>, <End_period>, <Type> )",
    "example": "",
    "docs": "https://dax.guide/cumipmt/"
  },
  {
    "name": "CUMPRINC",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算贷款在指定期间范围内累计偿还的本金。",
    "params": "CUMPRINC ( <Rate>, <Nper>, <Pv>, <Start_period>, <End_period>, <Type> )",
    "example": "",
    "docs": "https://dax.guide/cumprinc/"
  },
  {
    "name": "CUSTOMDATA",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "返回连接字符串中 CUSTOMDATA 参数传入的自定义文本。",
    "params": "CUSTOMDATA ( )",
    "example": "-- 返回连接字符串中 CUSTOMDATA 段的内容\nEVALUATE\n    ROW ( \"自定义数据\", CUSTOMDATA ( ) )",
    "docs": "https://dax.guide/customdata/",
    "examples": [
      {
        "code": "-- 返回连接字符串中 CUSTOMDATA 段的内容\nEVALUATE\n    ROW ( \"自定义数据\", CUSTOMDATA ( ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DATESWTD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回从本周首日到当前日期为止的日期集合（周至今）。",
    "params": "DATESWTD ( <Calendar> )",
    "example": "",
    "docs": "https://dax.guide/dateswtd/"
  },
  {
    "name": "DB",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "使用固定余额递减法计算资产在指定期间的折旧。",
    "params": "DB ( <Cost>, <Salvage>, <Life>, <Period> [, <Month>] )",
    "example": "",
    "docs": "https://dax.guide/db/"
  },
  {
    "name": "DDB",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "使用双倍（可指定系数）余额递减法计算资产折旧。",
    "params": "DDB ( <Cost>, <Salvage>, <Life>, <Period> [, <Factor>] )",
    "example": "",
    "docs": "https://dax.guide/ddb/"
  },
  {
    "name": "DEGREES",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "将弧度转换为角度。",
    "params": "DEGREES ( <Number> )",
    "example": "-- 将弧度转换为角度\nEVALUATE\n    ROW ( \"角度\", DEGREES ( PI () ) )",
    "docs": "https://dax.guide/degrees/",
    "examples": [
      {
        "code": "-- 将弧度转换为角度\nEVALUATE\n    ROW ( \"角度\", DEGREES ( PI () ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "DETAILROWS",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "返回某度量值明细行（drillthrough）定义所得到的数据。",
    "params": "DETAILROWS ( <Measure> )",
    "example": "-- 返回总计度量值对应的明细行（DETAILROWS 需在含度量值的模型上下文中执行）\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Product\", STRING, \"Amount\", INTEGER, { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 } } )\n    MEASURE Sales[总销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    DETAILROWS ( Sales[总销售额] )",
    "docs": "https://dax.guide/detailrows/",
    "examples": [
      {
        "code": "-- 返回总计度量值对应的明细行（DETAILROWS 需在含度量值的模型上下文中执行）\nDEFINE\n    TABLE Sales =\n        DATATABLE ( \"Product\", STRING, \"Amount\", INTEGER, { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 } } )\n    MEASURE Sales[总销售额] = SUM ( Sales[Amount] )\nEVALUATE\n    DETAILROWS ( Sales[总销售额] )",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "DISC",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算证券的贴现率。",
    "params": "DISC ( <Settlement>, <Maturity>, <Pr>, <Redemption> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/disc/"
  },
  {
    "name": "DOLLARDE",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "将整数加分数表示的价格（如 1.02 表 1又2/32）转为十进制。",
    "params": "DOLLARDE ( <Fractional_dollar>, <Fraction> )",
    "example": "",
    "docs": "https://dax.guide/dollarde/"
  },
  {
    "name": "DOLLARFR",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "将十进制价格转换为整数加分数表示的价格。",
    "params": "DOLLARFR ( <Decimal_dollar>, <Fraction> )",
    "example": "",
    "docs": "https://dax.guide/dollarfr/"
  },
  {
    "name": "DURATION",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算证券的修正久期，衡量其对利率变动的敏感性。",
    "params": "DURATION ( <Settlement>, <Maturity>, <Coupon>, <Yld>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/duration/"
  },
  {
    "name": "EARLIER",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "在嵌套行上下文中引用外层当前行的列值。",
    "params": "EARLIER ( <ColumnName> [, <Number>] )",
    "example": "-- 在嵌套迭代中引用外层当前行的值（用于计算列）\n-- 例：排名 = COUNTROWS ( FILTER ( Sales, Sales[Amount] >= EARLIER ( Sales[Amount] ) ) )\nEVALUATE\n    ROW ( \"说明\", \"EARLIER 用于引用外层行上下文\" )",
    "docs": "https://dax.guide/earlier/",
    "examples": [
      {
        "code": "-- 在嵌套迭代中引用外层当前行的值（用于计算列）\n-- 例：排名 = COUNTROWS ( FILTER ( Sales, Sales[Amount] >= EARLIER ( Sales[Amount] ) ) )\nEVALUATE\n    ROW ( \"说明\", \"EARLIER 用于引用外层行上下文\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "EARLIEST",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "在多级嵌套行上下文中引用最外层的当前行。",
    "params": "EARLIEST ( <ColumnName> )",
    "example": "-- 在嵌套迭代中引用最外层当前行的值\nEVALUATE\n    ROW ( \"说明\", \"EARLIEST 是 EARLIER 的更外层版本\" )",
    "docs": "https://dax.guide/earliest/",
    "examples": [
      {
        "code": "-- 在嵌套迭代中引用最外层当前行的值\nEVALUATE\n    ROW ( \"说明\", \"EARLIEST 是 EARLIER 的更外层版本\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "EFFECT",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回考虑复利后的实际年利率（年化有效利率）。",
    "params": "EFFECT ( <Nominal_rate>, <Npery> )",
    "example": "",
    "docs": "https://dax.guide/effect/"
  },
  {
    "name": "ENDOFWEEK",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回指定日期所在周的最后一天。",
    "params": "ENDOFWEEK ( <Calendar> )",
    "example": "",
    "docs": "https://dax.guide/endofweek/"
  },
  {
    "name": "EVALUATEANDLOG",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "执行查询并把中间结果记录到 DAX 调试器以便排查。",
    "params": "EVALUATEANDLOG ( <Value> [, <Label>] [, <MaxRows>] )",
    "example": "",
    "docs": "https://dax.guide/evaluateandlog/"
  },
  {
    "name": "EVEN",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "将数值向上舍入到最接近的偶数。",
    "params": "EVEN ( <Number> )",
    "example": "-- 向上取整到最接近的偶数\nEVALUATE\n    ROW ( \"偶数\", EVEN ( 3 ) )",
    "docs": "https://dax.guide/even/",
    "examples": [
      {
        "code": "-- 向上取整到最接近的偶数\nEVALUATE\n    ROW ( \"偶数\", EVEN ( 3 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "EXPAND",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "在查询结果中展开（下钻）指定列的分组。",
    "params": "EXPAND ( [<Expression>] [, <Axis>] [, <Column> [, <Column> [, … ] ] ] [, <N>] )",
    "example": "",
    "docs": "https://dax.guide/expand/"
  },
  {
    "name": "EXPANDALL",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "展开查询结果中的所有分组。",
    "params": "EXPANDALL ( [<Expression>], <Axis> )",
    "example": "",
    "docs": "https://dax.guide/expandall/"
  },
  {
    "name": "EXPON.DIST",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回指数分布的累积概率或概率密度。",
    "params": "EXPON.DIST ( <X>, <Lambda>, <Cumulative> )",
    "example": "-- 计算指数分布在 x=1、λ=1 处的概率密度\nEVALUATE\n    ROW ( \"概率\", EXPON.DIST ( 1, 1, FALSE ) )",
    "docs": "https://dax.guide/expon-dist/",
    "examples": [
      {
        "code": "-- 计算指数分布在 x=1、λ=1 处的概率密度\nEVALUATE\n    ROW ( \"概率\", EXPON.DIST ( 1, 1, FALSE ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "EXTERNALMEASURE",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "引用定义在其他模型或共享表达式中的度量值。",
    "params": "EXTERNALMEASURE ( <MeasureName>, <DataType>, <Connection> )",
    "example": "",
    "docs": "https://dax.guide/externalmeasure/"
  },
  {
    "name": "FACT",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回非负整数的阶乘。",
    "params": "FACT ( <Number> )",
    "example": "-- 计算 5 的阶乘\nEVALUATE\n    ROW ( \"阶乘\", FACT ( 5 ) )",
    "docs": "https://dax.guide/fact/",
    "examples": [
      {
        "code": "-- 计算 5 的阶乘\nEVALUATE\n    ROW ( \"阶乘\", FACT ( 5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FILTERCLUSTER",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "在查询中按聚类对结果分组并筛选，辅助查询折叠。",
    "params": "FILTERCLUSTER( <GroupBy_ColumnName> [, <GroupBy_ColumnName> [, … ] ], <FilterTable> [, <FilterTable> [, … ] ], <Separator>, <TableScan> [, <TableScan> [, … ] ] )",
    "example": "",
    "docs": "https://dax.guide/filtercluster/"
  },
  {
    "name": "FILTERS",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "返回当前上下文里对指定列生效的筛选器集合。",
    "params": "FILTERS ( <ColumnName> )",
    "example": "-- 返回当前对类别列生效的筛选值\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"筛选\", CALCULATE ( FILTERS ( T[Cat] ), T[Cat] = \"手机\" ) )",
    "docs": "https://dax.guide/filters/",
    "examples": [
      {
        "code": "-- 返回当前对类别列生效的筛选值\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"筛选\", CALCULATE ( FILTERS ( T[Cat] ), T[Cat] = \"手机\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "FIRST",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "按指定顺序排序后返回结果集的第一行。",
    "params": "FIRST ( <Column> [, <Axis>] [, <OrderBy>] [, <Blanks>] [, <Reset>] )",
    "example": "",
    "docs": "https://dax.guide/first/"
  },
  {
    "name": "FIRSTNONBLANKVALUE",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "按给定排序返回第一个表达式非空的值。",
    "params": "FIRSTNONBLANKVALUE ( <ColumnName>, <Expression> )",
    "example": "-- 按日期顺序返回首个有销售额的日期对应的金额\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Date\", DATETIME, \"Amount\", INTEGER,\n            { { \"2024-01-01\", BLANK () }, { \"2024-01-02\", 100 }, { \"2024-01-03\", 200 } }\n        )\nEVALUATE\n    ROW ( \"首非空\", FIRSTNONBLANKVALUE ( Sales[Date], SUM ( Sales[Amount] ) ) )",
    "docs": "https://dax.guide/firstnonblankvalue/",
    "examples": [
      {
        "code": "-- 按日期顺序返回首个有销售额的日期对应的金额\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Date\", DATETIME, \"Amount\", INTEGER,\n            { { \"2024-01-01\", BLANK () }, { \"2024-01-02\", 100 }, { \"2024-01-03\", 200 } }\n        )\nEVALUATE\n    ROW ( \"首非空\", FIRSTNONBLANKVALUE ( Sales[Date], SUM ( Sales[Amount] ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "GENERATESERIES",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "返回由起始值、结束值和步长生成的连续数值表。",
    "params": "GENERATESERIES ( <StartValue>, <EndValue> [, <IncrementValue>] )",
    "example": "-- 生成 1 到 10 的整数序列（步长为 1）\nEVALUATE\n    GENERATESERIES ( 1, 10, 1 )",
    "docs": "https://dax.guide/generateseries/",
    "examples": [
      {
        "code": "-- 生成 1 到 10 的整数序列（步长为 1）\nEVALUATE\n    GENERATESERIES ( 1, 10, 1 )",
        "tryit": null
      }
    ]
  },
  {
    "name": "GROUPCROSSAPPLY",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "在查询中对分组结果逐组执行 CROSS APPLY 关联计算。",
    "params": "GROUPCROSSAPPLY ( <GroupBy_ColumnName> [, <GroupBy_ColumnName> [, … ] ], <FilterTable> [, <FilterTable> [, … ] ] [, <Name>, <Expression> [, … ] ] )",
    "example": "",
    "docs": "https://dax.guide/groupcrossapply/"
  },
  {
    "name": "GROUPCROSSAPPLYTABLE",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "以表形式返回 GROUPCROSSAPPLY 的分组关联结果。",
    "params": "GROUPCROSSAPPLY ( <GroupBy_ColumnName> [, <GroupBy_ColumnName> [, … ] ], <FilterTable> [, <FilterTable> [, … ] ] [, <Name>, <TableExpression> [, … ] ] )",
    "example": "",
    "docs": "https://dax.guide/groupcrossapplytable/"
  },
  {
    "name": "HASH",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "返回输入值的哈希码，可用于比较或分区。",
    "params": "HASH ( <Expression> [, <Expression> [, … ] ] )",
    "example": "",
    "docs": "https://dax.guide/hash/"
  },
  {
    "name": "HASONEFILTER",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断指定列是否仅受单个筛选值影响。",
    "params": "HASONEFILTER ( <ColumnName> )",
    "example": "-- 判断类别列是否只被筛选了一个值\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"唯一筛选\", CALCULATE ( HASONEFILTER ( T[Cat] ), T[Cat] = \"手机\" ) )",
    "docs": "https://dax.guide/hasonefilter/",
    "examples": [
      {
        "code": "-- 判断类别列是否只被筛选了一个值\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    ROW ( \"唯一筛选\", CALCULATE ( HASONEFILTER ( T[Cat] ), T[Cat] = \"手机\" ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "IGNORE",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "在查询排序中忽略指定列，仅用于排序修饰。",
    "params": "IGNORE ( <Measure_Expression> )",
    "example": "-- 在条件汇总中忽略某度量值的非空判断（配合 SUBTOTAL）\n-- IGNORE ( 度量表达式 )\nEVALUATE\n    ROW ( \"说明\", \"用于条件小计计算\" )",
    "docs": "https://dax.guide/ignore/",
    "examples": [
      {
        "code": "-- 在条件汇总中忽略某度量值的非空判断（配合 SUBTOTAL）\n-- IGNORE ( 度量表达式 )\nEVALUATE\n    ROW ( \"说明\", \"用于条件小计计算\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.ALTERNATEOFDEFINITIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型中“备用维度”定义的明细。",
    "params": "INFO.ALTERNATEOFDEFINITIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中“备用维度”定义\nEVALUATE\n    INFO.ALTERNATEOFDEFINITIONS()",
    "docs": "https://dax.guide/info-alternateofdefinitions/",
    "examples": [
      {
        "code": "-- 返回模型中“备用维度”定义\nEVALUATE\n    INFO.ALTERNATEOFDEFINITIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.ANNOTATIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回对象上批注（注解）信息的明细。",
    "params": "INFO.ANNOTATIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回对象上批注（注解）信息\nEVALUATE\n    INFO.ANNOTATIONS()",
    "docs": "https://dax.guide/info-annotations/",
    "examples": [
      {
        "code": "-- 返回对象上批注（注解）信息\nEVALUATE\n    INFO.ANNOTATIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.ATTRIBUTEHIERARCHIES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回属性层次结构（不规则层级）定义的明细。",
    "params": "INFO.ATTRIBUTEHIERARCHIES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回属性层次结构（不规则层级）定义\nEVALUATE\n    INFO.ATTRIBUTEHIERARCHIES()",
    "docs": "https://dax.guide/info-attributehierarchies/",
    "examples": [
      {
        "code": "-- 返回属性层次结构（不规则层级）定义\nEVALUATE\n    INFO.ATTRIBUTEHIERARCHIES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.ATTRIBUTEHIERARCHYSTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回属性层次结构存储分段的明细。",
    "params": "INFO.ATTRIBUTEHIERARCHYSTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回属性层次结构存储分段\nEVALUATE\n    INFO.ATTRIBUTEHIERARCHYSTORAGES()",
    "docs": "https://dax.guide/info-attributehierarchystorages/",
    "examples": [
      {
        "code": "-- 返回属性层次结构存储分段\nEVALUATE\n    INFO.ATTRIBUTEHIERARCHYSTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.CALCDEPENDENCY",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回对象间计算依赖关系（谁引用谁）的明细。",
    "params": "INFO.CALCDEPENDENCY ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回对象间计算依赖关系（谁引用谁）\nEVALUATE\n    INFO.CALCDEPENDENCY()",
    "docs": "https://dax.guide/info-calcdependency/",
    "examples": [
      {
        "code": "-- 返回对象间计算依赖关系（谁引用谁）\nEVALUATE\n    INFO.CALCDEPENDENCY()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.CALCULATIONGROUPS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型中计算组的定义明细。",
    "params": "INFO.CALCULATIONGROUPS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中计算组的定义明细\nEVALUATE\n    INFO.CALCULATIONGROUPS()",
    "docs": "https://dax.guide/info-calculationgroups/",
    "examples": [
      {
        "code": "-- 返回模型中计算组的定义明细\nEVALUATE\n    INFO.CALCULATIONGROUPS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.CALCULATIONITEMS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回计算组中各项（Calculation Item）的明细。",
    "params": "INFO.CALCULATIONITEMS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回计算组中各项（Calculation Item）\nEVALUATE\n    INFO.CALCULATIONITEMS()",
    "docs": "https://dax.guide/info-calculationitems/",
    "examples": [
      {
        "code": "-- 返回计算组中各项（Calculation Item）\nEVALUATE\n    INFO.CALCULATIONITEMS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.CALENDARCOLUMNGROUPS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回日历列分组（时间智能分组）定义的明细。",
    "params": "INFO.CALENDARCOLUMNGROUPS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回日历列分组（时间智能分组）定义\nEVALUATE\n    INFO.CALENDARCOLUMNGROUPS()",
    "docs": "https://dax.guide/info-calendarcolumngroups/",
    "examples": [
      {
        "code": "-- 返回日历列分组（时间智能分组）定义\nEVALUATE\n    INFO.CALENDARCOLUMNGROUPS()",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "INFO.CALENDARCOLUMNREFERENCES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回日历列引用关系的明细。",
    "params": "INFO.CALENDARCOLUMNREFERENCES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回日历列引用关系\nEVALUATE\n    INFO.CALENDARCOLUMNREFERENCES()",
    "docs": "https://dax.guide/info-calendarcolumnreferences/",
    "examples": [
      {
        "code": "-- 返回日历列引用关系\nEVALUATE\n    INFO.CALENDARCOLUMNREFERENCES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.CALENDARS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型中日历（时间维度）定义的明细。",
    "params": "INFO.CALENDARS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中日历（时间维度）定义\nEVALUATE\n    INFO.CALENDARS()",
    "docs": "https://dax.guide/info-calendars/",
    "examples": [
      {
        "code": "-- 返回模型中日历（时间维度）定义\nEVALUATE\n    INFO.CALENDARS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.CATALOGS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回数据库目录（Catalog）信息的明细。",
    "params": "INFO.CATALOGS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回数据库目录（Catalog）信息\nEVALUATE\n    INFO.CATALOGS()",
    "docs": "https://dax.guide/info-catalogs/",
    "examples": [
      {
        "code": "-- 返回数据库目录（Catalog）信息\nEVALUATE\n    INFO.CATALOGS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.CHANGEDPROPERTIES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回对象变更属性记录的明细。",
    "params": "INFO.CHANGEDPROPERTIES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回对象变更属性记录\nEVALUATE\n    INFO.CHANGEDPROPERTIES()",
    "docs": "https://dax.guide/info-changedproperties/",
    "examples": [
      {
        "code": "-- 返回对象变更属性记录\nEVALUATE\n    INFO.CHANGEDPROPERTIES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.COLUMNPARTITIONSTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回列在各分区中存储分段的明细。",
    "params": "INFO.COLUMNPARTITIONSTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回列在各分区中存储分段\nEVALUATE\n    INFO.COLUMNPARTITIONSTORAGES()",
    "docs": "https://dax.guide/info-columnpartitionstorages/",
    "examples": [
      {
        "code": "-- 返回列在各分区中存储分段\nEVALUATE\n    INFO.COLUMNPARTITIONSTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.COLUMNPERMISSIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回列级权限（RLS）定义的明细。",
    "params": "INFO.COLUMNPERMISSIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回列级权限（RLS）定义\nEVALUATE\n    INFO.COLUMNPERMISSIONS()",
    "docs": "https://dax.guide/info-columnpermissions/",
    "examples": [
      {
        "code": "-- 返回列级权限（RLS）定义\nEVALUATE\n    INFO.COLUMNPERMISSIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.COLUMNSTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回列存储分段（数据段）的明细。",
    "params": "INFO.COLUMNSTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回列存储分段（数据段）\nEVALUATE\n    INFO.COLUMNSTORAGES()",
    "docs": "https://dax.guide/info-columnstorages/",
    "examples": [
      {
        "code": "-- 返回列存储分段（数据段）\nEVALUATE\n    INFO.COLUMNSTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.CSDLMETADATA",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型 CSDL 元数据信息的明细。",
    "params": "INFO.CSDLMETADATA ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型 CSDL 元数据信息\nEVALUATE\n    INFO.CSDLMETADATA()",
    "docs": "https://dax.guide/info-csdlmetadata/",
    "examples": [
      {
        "code": "-- 返回模型 CSDL 元数据信息\nEVALUATE\n    INFO.CSDLMETADATA()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.CULTURES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型多语言区域性（翻译）定义的明细。",
    "params": "INFO.CULTURES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型多语言区域性（翻译）定义\nEVALUATE\n    INFO.CULTURES()",
    "docs": "https://dax.guide/info-cultures/",
    "examples": [
      {
        "code": "-- 返回模型多语言区域性（翻译）定义\nEVALUATE\n    INFO.CULTURES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.DATACOVERAGEDEFINITIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回数据覆盖（增量刷新范围）定义的明细。",
    "params": "INFO.DATACOVERAGEDEFINITIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回数据覆盖（增量刷新范围）定义\nEVALUATE\n    INFO.DATACOVERAGEDEFINITIONS()",
    "docs": "https://dax.guide/info-datacoveragedefinitions/",
    "examples": [
      {
        "code": "-- 返回数据覆盖（增量刷新范围）定义\nEVALUATE\n    INFO.DATACOVERAGEDEFINITIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.DATASOURCES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型数据源连接信息的明细。",
    "params": "INFO.DATASOURCES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型数据源连接信息\nEVALUATE\n    INFO.DATASOURCES()",
    "docs": "https://dax.guide/info-datasources/",
    "examples": [
      {
        "code": "-- 返回模型数据源连接信息\nEVALUATE\n    INFO.DATASOURCES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.DELTATABLEMETADATASTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回增量表元数据存储的明细。",
    "params": "INFO.DELTATABLEMETADATASTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回增量表元数据存储\nEVALUATE\n    INFO.DELTATABLEMETADATASTORAGES()",
    "docs": "https://dax.guide/info-deltatablemetadatastorages/",
    "examples": [
      {
        "code": "-- 返回增量表元数据存储\nEVALUATE\n    INFO.DELTATABLEMETADATASTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.DEPENDENCIES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回对象依赖关系的明细。",
    "params": "INFO.DEPENDENCIES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回对象依赖关系\nEVALUATE\n    INFO.DEPENDENCIES()",
    "docs": "https://dax.guide/info-dependencies/",
    "examples": [
      {
        "code": "-- 返回对象依赖关系\nEVALUATE\n    INFO.DEPENDENCIES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.DETAILROWSDEFINITIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回明细行（drillthrough）定义的明细。",
    "params": "INFO.DETAILROWSDEFINITIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回明细行（drillthrough）定义\nEVALUATE\n    INFO.DETAILROWSDEFINITIONS()",
    "docs": "https://dax.guide/info-detailrowsdefinitions/",
    "examples": [
      {
        "code": "-- 返回明细行（drillthrough）定义\nEVALUATE\n    INFO.DETAILROWSDEFINITIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.DICTIONARYSTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回字典编码存储分段的明细。",
    "params": "INFO.DICTIONARYSTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回字典编码存储分段\nEVALUATE\n    INFO.DICTIONARYSTORAGES()",
    "docs": "https://dax.guide/info-dictionarystorages/",
    "examples": [
      {
        "code": "-- 返回字典编码存储分段\nEVALUATE\n    INFO.DICTIONARYSTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.EXCLUDEDARTIFACTS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回被排除对象（如增量刷新排除项）的明细。",
    "params": "INFO.EXCLUDEDARTIFACTS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回被排除对象（如增量刷新排除项）\nEVALUATE\n    INFO.EXCLUDEDARTIFACTS()",
    "docs": "https://dax.guide/info-excludedartifacts/",
    "examples": [
      {
        "code": "-- 返回被排除对象（如增量刷新排除项）\nEVALUATE\n    INFO.EXCLUDEDARTIFACTS()",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "INFO.EXPRESSIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回命名表达式（共享表达式）的明细。",
    "params": "INFO.EXPRESSIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回命名表达式（共享表达式）\nEVALUATE\n    INFO.EXPRESSIONS()",
    "docs": "https://dax.guide/info-expressions/",
    "examples": [
      {
        "code": "-- 返回命名表达式（共享表达式）\nEVALUATE\n    INFO.EXPRESSIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.EXTENDEDPROPERTIES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回对象扩展属性信息的明细。",
    "params": "INFO.EXTENDEDPROPERTIES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回对象扩展属性信息\nEVALUATE\n    INFO.EXTENDEDPROPERTIES()",
    "docs": "https://dax.guide/info-extendedproperties/",
    "examples": [
      {
        "code": "-- 返回对象扩展属性信息\nEVALUATE\n    INFO.EXTENDEDPROPERTIES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.FORMATSTRINGDEFINITIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回格式字符串定义的明细。",
    "params": "INFO.FORMATSTRINGDEFINITIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回格式字符串定义\nEVALUATE\n    INFO.FORMATSTRINGDEFINITIONS()",
    "docs": "https://dax.guide/info-formatstringdefinitions/",
    "examples": [
      {
        "code": "-- 返回格式字符串定义\nEVALUATE\n    INFO.FORMATSTRINGDEFINITIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.FUNCTIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型所用函数信息的明细。",
    "params": "INFO.FUNCTIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型所用函数信息\nEVALUATE\n    INFO.FUNCTIONS()",
    "docs": "https://dax.guide/info-functions/",
    "examples": [
      {
        "code": "-- 返回模型所用函数信息\nEVALUATE\n    INFO.FUNCTIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.GENERALSEGMENTMAPSEGMENTMETADATASTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回通用段映射段元数据存储的明细。",
    "params": "INFO.GENERALSEGMENTMAPSEGMENTMETADATASTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回通用段映射段元数据存储\nEVALUATE\n    INFO.GENERALSEGMENTMAPSEGMENTMETADATASTORAGES()",
    "docs": "https://dax.guide/info-generalsegmentmapsegmentmetadatastorages/",
    "examples": [
      {
        "code": "-- 返回通用段映射段元数据存储\nEVALUATE\n    INFO.GENERALSEGMENTMAPSEGMENTMETADATASTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.GROUPBYCOLUMNS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回分组列（聚合分组依据）定义的明细。",
    "params": "INFO.GROUPBYCOLUMNS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回分组列（聚合分组依据）定义\nEVALUATE\n    INFO.GROUPBYCOLUMNS()",
    "docs": "https://dax.guide/info-groupbycolumns/",
    "examples": [
      {
        "code": "-- 返回分组列（聚合分组依据）定义\nEVALUATE\n    INFO.GROUPBYCOLUMNS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.HIERARCHIES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型中用户层次结构定义的明细。",
    "params": "INFO.HIERARCHIES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中用户层次结构定义\nEVALUATE\n    INFO.HIERARCHIES()",
    "docs": "https://dax.guide/info-hierarchies/",
    "examples": [
      {
        "code": "-- 返回模型中用户层次结构定义\nEVALUATE\n    INFO.HIERARCHIES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.HIERARCHYSTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回层次结构存储分段的明细。",
    "params": "INFO.HIERARCHYSTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回层次结构存储分段\nEVALUATE\n    INFO.HIERARCHYSTORAGES()",
    "docs": "https://dax.guide/info-hierarchystorages/",
    "examples": [
      {
        "code": "-- 返回层次结构存储分段\nEVALUATE\n    INFO.HIERARCHYSTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.KPIS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回 KPI 定义的明细。",
    "params": "INFO.KPIS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回 KPI 定义\nEVALUATE\n    INFO.KPIS()",
    "docs": "https://dax.guide/info-kpis/",
    "examples": [
      {
        "code": "-- 返回 KPI 定义\nEVALUATE\n    INFO.KPIS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.LEVELS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回层次结构各层级定义的明细。",
    "params": "INFO.LEVELS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回层次结构各层级定义\nEVALUATE\n    INFO.LEVELS()",
    "docs": "https://dax.guide/info-levels/",
    "examples": [
      {
        "code": "-- 返回层次结构各层级定义\nEVALUATE\n    INFO.LEVELS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.LINGUISTICMETADATA",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回语言元数据（排序与分词规则）的明细。",
    "params": "INFO.LINGUISTICMETADATA ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回语言元数据（排序与分词规则）\nEVALUATE\n    INFO.LINGUISTICMETADATA()",
    "docs": "https://dax.guide/info-linguisticmetadata/",
    "examples": [
      {
        "code": "-- 返回语言元数据（排序与分词规则）\nEVALUATE\n    INFO.LINGUISTICMETADATA()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.MODEL",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型整体（名称、版本等）信息的明细。",
    "params": "INFO.MODEL ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型整体（名称、版本等）信息\nEVALUATE\n    INFO.MODEL()",
    "docs": "https://dax.guide/info-model/",
    "examples": [
      {
        "code": "-- 返回模型整体（名称、版本等）信息\nEVALUATE\n    INFO.MODEL()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.OBJECTTRANSLATIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回对象翻译（多语言名称）定义的明细。",
    "params": "INFO.OBJECTTRANSLATIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回对象翻译（多语言名称）定义\nEVALUATE\n    INFO.OBJECTTRANSLATIONS()",
    "docs": "https://dax.guide/info-objecttranslations/",
    "examples": [
      {
        "code": "-- 返回对象翻译（多语言名称）定义\nEVALUATE\n    INFO.OBJECTTRANSLATIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.PARQUETFILESTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回 Parquet 文件存储分段的明细。",
    "params": "INFO.PARQUETFILESTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回 Parquet 文件存储分段\nEVALUATE\n    INFO.PARQUETFILESTORAGES()",
    "docs": "https://dax.guide/info-parquetfilestorages/",
    "examples": [
      {
        "code": "-- 返回 Parquet 文件存储分段\nEVALUATE\n    INFO.PARQUETFILESTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.PARTITIONSTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回分区存储分段（数据段）的明细。",
    "params": "INFO.PARTITIONSTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回分区存储分段（数据段）\nEVALUATE\n    INFO.PARTITIONSTORAGES()",
    "docs": "https://dax.guide/info-partitionstorages/",
    "examples": [
      {
        "code": "-- 返回分区存储分段（数据段）\nEVALUATE\n    INFO.PARTITIONSTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.PERSPECTIVECOLUMNS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回透视中列（字段）可见性定义的明细。",
    "params": "INFO.PERSPECTIVECOLUMNS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回透视中列（字段）可见性定义\nEVALUATE\n    INFO.PERSPECTIVECOLUMNS()",
    "docs": "https://dax.guide/info-perspectivecolumns/",
    "examples": [
      {
        "code": "-- 返回透视中列（字段）可见性定义\nEVALUATE\n    INFO.PERSPECTIVECOLUMNS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.PERSPECTIVEHIERARCHIES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回透视中层次结构可见性定义的明细。",
    "params": "INFO.PERSPECTIVEHIERARCHIES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回透视中层次结构可见性定义\nEVALUATE\n    INFO.PERSPECTIVEHIERARCHIES()",
    "docs": "https://dax.guide/info-perspectivehierarchies/",
    "examples": [
      {
        "code": "-- 返回透视中层次结构可见性定义\nEVALUATE\n    INFO.PERSPECTIVEHIERARCHIES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.PERSPECTIVEMEASURES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型中各透视所包含的度量值元数据。",
    "params": "INFO.PERSPECTIVEMEASURES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中各透视所包含的度量值元数据\nEVALUATE\n    INFO.PERSPECTIVEMEASURES()",
    "docs": "https://dax.guide/info-perspectivemeasures/",
    "examples": [
      {
        "code": "-- 返回模型中各透视所包含的度量值元数据\nEVALUATE\n    INFO.PERSPECTIVEMEASURES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.PERSPECTIVES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型中已定义的透视（视图）列表信息。",
    "params": "INFO.PERSPECTIVES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中已定义的透视（视图）列表信息\nEVALUATE\n    INFO.PERSPECTIVES()",
    "docs": "https://dax.guide/info-perspectives/",
    "examples": [
      {
        "code": "-- 返回模型中已定义的透视（视图）列表信息\nEVALUATE\n    INFO.PERSPECTIVES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.PERSPECTIVETABLES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回各透视中包含的表及其关联关系信息。",
    "params": "INFO.PERSPECTIVETABLES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回各透视中包含的表及其关联关系信息\nEVALUATE\n    INFO.PERSPECTIVETABLES()",
    "docs": "https://dax.guide/info-perspectivetables/",
    "examples": [
      {
        "code": "-- 返回各透视中包含的表及其关联关系信息\nEVALUATE\n    INFO.PERSPECTIVETABLES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.PROPERTIES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型级别属性（如名称、版本）的信息。",
    "params": "INFO.PROPERTIES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型级别属性（如名称、版本）\nEVALUATE\n    INFO.PROPERTIES()",
    "docs": "https://dax.guide/info-properties/",
    "examples": [
      {
        "code": "-- 返回模型级别属性（如名称、版本）\nEVALUATE\n    INFO.PROPERTIES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.QUERYGROUPS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回查询组的定义与成员信息。",
    "params": "INFO.QUERYGROUPS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回查询组的定义与成员\nEVALUATE\n    INFO.QUERYGROUPS()",
    "docs": "https://dax.guide/info-querygroups/",
    "examples": [
      {
        "code": "-- 返回查询组的定义与成员\nEVALUATE\n    INFO.QUERYGROUPS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.REFRESHPOLICIES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回表的增量刷新策略配置信息。",
    "params": "INFO.REFRESHPOLICIES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回表的增量刷新策略配置信息\nEVALUATE\n    INFO.REFRESHPOLICIES()",
    "docs": "https://dax.guide/info-refreshpolicies/",
    "examples": [
      {
        "code": "-- 返回表的增量刷新策略配置信息\nEVALUATE\n    INFO.REFRESHPOLICIES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.RELATEDCOLUMNDETAILS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回关系两端列的映射细节信息。",
    "params": "INFO.RELATEDCOLUMNDETAILS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回关系两端列的映射细节信息\nEVALUATE\n    INFO.RELATEDCOLUMNDETAILS()",
    "docs": "https://dax.guide/info-relatedcolumndetails/",
    "examples": [
      {
        "code": "-- 返回关系两端列的映射细节信息\nEVALUATE\n    INFO.RELATEDCOLUMNDETAILS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.RELATIONSHIPINDEXSTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回关系索引的物理存储信息。",
    "params": "INFO.RELATIONSHIPINDEXSTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回关系索引的物理存储信息\nEVALUATE\n    INFO.RELATIONSHIPINDEXSTORAGES()",
    "docs": "https://dax.guide/info-relationshipindexstorages/",
    "examples": [
      {
        "code": "-- 返回关系索引的物理存储信息\nEVALUATE\n    INFO.RELATIONSHIPINDEXSTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.RELATIONSHIPSTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回关系数据的存储位置与结构信息。",
    "params": "INFO.RELATIONSHIPSTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回关系数据的存储位置与结构信息\nEVALUATE\n    INFO.RELATIONSHIPSTORAGES()",
    "docs": "https://dax.guide/info-relationshipstorages/",
    "examples": [
      {
        "code": "-- 返回关系数据的存储位置与结构信息\nEVALUATE\n    INFO.RELATIONSHIPSTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.ROLEMEMBERSHIPS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回每个角色所包含成员的身份信息。",
    "params": "INFO.ROLEMEMBERSHIPS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回每个角色所包含成员的身份信息\nEVALUATE\n    INFO.ROLEMEMBERSHIPS()",
    "docs": "https://dax.guide/info-rolememberships/",
    "examples": [
      {
        "code": "-- 返回每个角色所包含成员的身份信息\nEVALUATE\n    INFO.ROLEMEMBERSHIPS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.ROLES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型中已定义的安全角色信息。",
    "params": "INFO.ROLES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中已定义的安全角色信息\nEVALUATE\n    INFO.ROLES()",
    "docs": "https://dax.guide/info-roles/",
    "examples": [
      {
        "code": "-- 返回模型中已定义的安全角色信息\nEVALUATE\n    INFO.ROLES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.SEGMENTMAPSTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回数据段映射表的存储信息。",
    "params": "INFO.SEGMENTMAPSTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回数据段映射表的存储信息\nEVALUATE\n    INFO.SEGMENTMAPSTORAGES()",
    "docs": "https://dax.guide/info-segmentmapstorages/",
    "examples": [
      {
        "code": "-- 返回数据段映射表的存储信息\nEVALUATE\n    INFO.SEGMENTMAPSTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.SEGMENTSTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回数据段（segment）的物理存储信息。",
    "params": "INFO.SEGMENTSTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回数据段（segment）的物理存储信息\nEVALUATE\n    INFO.SEGMENTSTORAGES()",
    "docs": "https://dax.guide/info-segmentstorages/",
    "examples": [
      {
        "code": "-- 返回数据段（segment）的物理存储信息\nEVALUATE\n    INFO.SEGMENTSTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.STORAGEFILES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型存储文件的相关信息。",
    "params": "INFO.STORAGEFILES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型存储文件的相关信息\nEVALUATE\n    INFO.STORAGEFILES()",
    "docs": "https://dax.guide/info-storagefiles/",
    "examples": [
      {
        "code": "-- 返回模型存储文件的相关信息\nEVALUATE\n    INFO.STORAGEFILES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.STORAGEFOLDERS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回存储目录（文件夹）结构信息。",
    "params": "INFO.STORAGEFOLDERS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回存储目录（文件夹）结构信息\nEVALUATE\n    INFO.STORAGEFOLDERS()",
    "docs": "https://dax.guide/info-storagefolders/",
    "examples": [
      {
        "code": "-- 返回存储目录（文件夹）结构信息\nEVALUATE\n    INFO.STORAGEFOLDERS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.STORAGETABLECOLUMNS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回存储表各列的编码与统计信息。",
    "params": "INFO.STORAGETABLECOLUMNS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回存储表各列的编码与统计信息\nEVALUATE\n    INFO.STORAGETABLECOLUMNS()",
    "docs": "https://dax.guide/info-storagetablecolumns/",
    "examples": [
      {
        "code": "-- 返回存储表各列的编码与统计信息\nEVALUATE\n    INFO.STORAGETABLECOLUMNS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.STORAGETABLECOLUMNSEGMENTS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回存储表列下各数据段的细分信息。",
    "params": "INFO.STORAGETABLECOLUMNSEGMENTS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回存储表列下各数据段的细分信息\nEVALUATE\n    INFO.STORAGETABLECOLUMNSEGMENTS()",
    "docs": "https://dax.guide/info-storagetablecolumnsegments/",
    "examples": [
      {
        "code": "-- 返回存储表列下各数据段的细分信息\nEVALUATE\n    INFO.STORAGETABLECOLUMNSEGMENTS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.STORAGETABLES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回存储表的划分与段分布信息。",
    "params": "INFO.STORAGETABLES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回存储表的划分与段分布信息\nEVALUATE\n    INFO.STORAGETABLES()",
    "docs": "https://dax.guide/info-storagetables/",
    "examples": [
      {
        "code": "-- 返回存储表的划分与段分布信息\nEVALUATE\n    INFO.STORAGETABLES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.TABLEPERMISSIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回各表在不同角色下的权限设置。",
    "params": "INFO.TABLEPERMISSIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回各表在不同角色下的权限设置\nEVALUATE\n    INFO.TABLEPERMISSIONS()",
    "docs": "https://dax.guide/info-tablepermissions/",
    "examples": [
      {
        "code": "-- 返回各表在不同角色下的权限设置\nEVALUATE\n    INFO.TABLEPERMISSIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.TABLESTORAGES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回每张表的存储类型与分区信息。",
    "params": "INFO.TABLESTORAGES ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回每张表的存储类型与分区信息\nEVALUATE\n    INFO.TABLESTORAGES()",
    "docs": "https://dax.guide/info-tablestorages/",
    "examples": [
      {
        "code": "-- 返回每张表的存储类型与分区信息\nEVALUATE\n    INFO.TABLESTORAGES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.USERDEFINEDFUNCTIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回模型中用户自定义函数的信息。",
    "params": "INFO.USERDEFINEDFUNCTIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回模型中用户自定义函数\nEVALUATE\n    INFO.USERDEFINEDFUNCTIONS()",
    "docs": "https://dax.guide/info-userdefinedfunctions/",
    "examples": [
      {
        "code": "-- 返回模型中用户自定义函数\nEVALUATE\n    INFO.USERDEFINEDFUNCTIONS()",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "INFO.VARIATIONS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回钻取变体（显示文件夹路径）的信息。",
    "params": "INFO.VARIATIONS ( [<RestrictionName> [, [<RestrictionValue>] [, <RestrictionName> [, [<RestrictionValue>] [, … ] ] ] ] ] )",
    "example": "-- 返回钻取变体（显示文件夹路径）\nEVALUATE\n    INFO.VARIATIONS()",
    "docs": "https://dax.guide/info-variations/",
    "examples": [
      {
        "code": "-- 返回钻取变体（显示文件夹路径）\nEVALUATE\n    INFO.VARIATIONS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.VIEW.COLUMNS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回视图中列的定义与属性信息。",
    "params": "INFO.VIEW.COLUMNS ( )",
    "example": "-- 返回视图中列的定义与属性信息\nEVALUATE\n    INFO.VIEW.COLUMNS()",
    "docs": "https://dax.guide/info-view-columns/",
    "examples": [
      {
        "code": "-- 返回视图中列的定义与属性信息\nEVALUATE\n    INFO.VIEW.COLUMNS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.VIEW.MEASURES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回视图中度量值的定义信息。",
    "params": "INFO.VIEW.MEASURES ( )",
    "example": "-- 返回视图中度量值的定义信息\nEVALUATE\n    INFO.VIEW.MEASURES()",
    "docs": "https://dax.guide/info-view-measures/",
    "examples": [
      {
        "code": "-- 返回视图中度量值的定义信息\nEVALUATE\n    INFO.VIEW.MEASURES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.VIEW.RELATIONSHIPS",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回视图中关系的定义信息。",
    "params": "INFO.VIEW.RELATIONSHIPS ( )",
    "example": "-- 返回视图中关系的定义信息\nEVALUATE\n    INFO.VIEW.RELATIONSHIPS()",
    "docs": "https://dax.guide/info-view-relationships/",
    "examples": [
      {
        "code": "-- 返回视图中关系的定义信息\nEVALUATE\n    INFO.VIEW.RELATIONSHIPS()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INFO.VIEW.TABLES",
    "category": "INFO",
    "group": "INFO 函数",
    "isNew": false,
    "description": "返回视图中表的定义与结构信息。",
    "params": "INFO.VIEW.TABLES ( )",
    "example": "-- 返回视图中表的定义与结构信息\nEVALUATE\n    INFO.VIEW.TABLES()",
    "docs": "https://dax.guide/info-view-tables/",
    "examples": [
      {
        "code": "-- 返回视图中表的定义与结构信息\nEVALUATE\n    INFO.VIEW.TABLES()",
        "tryit": null
      }
    ]
  },
  {
    "name": "INTRATE",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算证券在贴现发行方式下的实际利率。",
    "params": "INTRATE ( <Settlement>, <Maturity>, <Investment>, <Redemption> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/intrate/"
  },
  {
    "name": "IPMT",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回贷款在指定计息期内应偿还的利息额。",
    "params": "IPMT ( <Rate>, <Per>, <Nper>, <Pv> [, <Fv>] [, <Type>] )",
    "example": "",
    "docs": "https://dax.guide/ipmt/"
  },
  {
    "name": "ISAFTER",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断当前行相对参照行在时间上是否更靠后。",
    "params": "ISAFTER ( <Value1>, <Value2> [, [<Order>] [, <Value1>, <Value2> [, [<Order>] [, … ] ] ] ] )",
    "example": "-- 判断第一个日期是否晚于第二个（用于时间比较）\nEVALUATE\n    ROW ( \"之后\", ISAFTER ( DATE ( 2024, 6, 1 ), DATE ( 2024, 1, 1 ), ASC ) )",
    "docs": "https://dax.guide/isafter/",
    "examples": [
      {
        "code": "-- 判断第一个日期是否晚于第二个（用于时间比较）\nEVALUATE\n    ROW ( \"之后\", ISAFTER ( DATE ( 2024, 6, 1 ), DATE ( 2024, 1, 1 ), ASC ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISATLEVEL",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "判断当前行在层级结构中是否处于指定级别。",
    "params": "ISATLEVEL ( <Column> )",
    "example": "",
    "docs": "https://dax.guide/isatlevel/"
  },
  {
    "name": "ISBOOLEAN",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断表达式的求值结果是否为布尔类型。",
    "params": "ISBOOLEAN ( <Value> )",
    "example": "",
    "docs": "https://dax.guide/isboolean/"
  },
  {
    "name": "ISCURRENCY",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "判断给定值是否为货币数据类型。",
    "params": "ISCURRENCY ( <Value> )",
    "example": "",
    "docs": "https://dax.guide/iscurrency/"
  },
  {
    "name": "ISDATETIME",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断给定值是否为日期时间数据类型。",
    "params": "ISDATETIME ( <Value> )",
    "example": "",
    "docs": "https://dax.guide/isdatetime/"
  },
  {
    "name": "ISDECIMAL",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断给定值是否为定点小数类型。",
    "params": "ISDECIMAL ( <Value> )",
    "example": "",
    "docs": "https://dax.guide/isdecimal/"
  },
  {
    "name": "ISDOUBLE",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断给定值是否为双精度浮点类型。",
    "params": "ISDOUBLE ( <Value> )",
    "example": "",
    "docs": "https://dax.guide/isdouble/"
  },
  {
    "name": "ISEVEN",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断数值是否能被 2 整除（即偶数）。",
    "params": "ISEVEN ( <Number> )",
    "example": "-- 判断数值是否为偶数\nEVALUATE\n    ROW ( \"偶数\", ISEVEN ( 4 ) )",
    "docs": "https://dax.guide/iseven/",
    "examples": [
      {
        "code": "-- 判断数值是否为偶数\nEVALUATE\n    ROW ( \"偶数\", ISEVEN ( 4 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISINSCOPE",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断某列是否处于当前视觉层级的筛选范围内。",
    "params": "ISINSCOPE ( <ColumnName> )",
    "example": "-- 判断类别列是否处于当前分组作用域中\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    SUMMARIZECOLUMNS ( T[Cat], \"在作用域\", ISINSCOPE ( T[Cat] ) )",
    "docs": "https://dax.guide/isinscope/",
    "examples": [
      {
        "code": "-- 判断类别列是否处于当前分组作用域中\nDEFINE\n    TABLE T = DATATABLE ( \"Cat\", STRING, { { \"手机\" }, { \"电脑\" } } )\nEVALUATE\n    SUMMARIZECOLUMNS ( T[Cat], \"在作用域\", ISINSCOPE ( T[Cat] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISINT64",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断给定值是否为 64 位整数类型。",
    "params": "ISINT64 ( <Value> )",
    "example": "",
    "docs": "https://dax.guide/isint64/"
  },
  {
    "name": "ISINTEGER",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "判断给定值是否为整数数据类型。",
    "params": "ISINTEGER ( <Value> )",
    "example": "",
    "docs": "https://dax.guide/isinteger/"
  },
  {
    "name": "ISNUMERIC",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断给定值是否为可参与运算的数值类型。",
    "params": "ISNUMERIC ( <Value> )",
    "example": "",
    "docs": "https://dax.guide/isnumeric/"
  },
  {
    "name": "ISO.CEILING",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "按 ISO 规则向上取整到指定基数的最近倍数。",
    "params": "ISO.CEILING ( <Number> [, <Significance>] )",
    "example": "-- 按 ISO 规则向上取整到指定基数\nEVALUATE\n    ROW ( \"上限\", ISO.CEILING ( 12.1, 5 ) )",
    "docs": "https://dax.guide/iso-ceiling/",
    "examples": [
      {
        "code": "-- 按 ISO 规则向上取整到指定基数\nEVALUATE\n    ROW ( \"上限\", ISO.CEILING ( 12.1, 5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISODD",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断数值除以 2 的余数是否为 1（即奇数）。",
    "params": "ISODD ( <Number> )",
    "example": "-- 判断数值是否为奇数\nEVALUATE\n    ROW ( \"奇数\", ISODD ( 3 ) )",
    "docs": "https://dax.guide/isodd/",
    "examples": [
      {
        "code": "-- 判断数值是否为奇数\nEVALUATE\n    ROW ( \"奇数\", ISODD ( 3 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISONORAFTER",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断当前行日期是否在参照日期之后或与之相等。",
    "params": "ISONORAFTER ( <Value1>, <Value2> [, [<Order>] [, <Value1>, <Value2> [, [<Order>] [, … ] ] ] ] )",
    "example": "-- 判断第一个值是否晚于或等于第二个（含等于）\nEVALUATE\n    ROW ( \"之后或相等\", ISONORAFTER ( DATE ( 2024, 6, 1 ), DATE ( 2024, 1, 1 ), ASC ) )",
    "docs": "https://dax.guide/isonorafter/",
    "examples": [
      {
        "code": "-- 判断第一个值是否晚于或等于第二个（含等于）\nEVALUATE\n    ROW ( \"之后或相等\", ISONORAFTER ( DATE ( 2024, 6, 1 ), DATE ( 2024, 1, 1 ), ASC ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ISPMT",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回在等额本金方式下指定期间的利息金额。",
    "params": "ISPMT ( <Rate>, <Per>, <Nper>, <Pv> )",
    "example": "",
    "docs": "https://dax.guide/ispmt/"
  },
  {
    "name": "ISSELECTEDMEASURE",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断当前所用度量值是否在给定的度量值列表中。",
    "params": "ISSELECTEDMEASURE ( <Measure> [, <Measure> [, … ] ] )",
    "example": "-- 判断当前选中的是否为指定度量值（需配合字段参数在度量值选择上下文中执行）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 } } )\n    MEASURE Sales[总] = SUM ( Sales[Amount] )\nEVALUATE\n    ROW ( \"选中\", ISSELECTEDMEASURE ( [总] ) )",
    "docs": "https://dax.guide/isselectedmeasure/",
    "examples": [
      {
        "code": "-- 判断当前选中的是否为指定度量值（需配合字段参数在度量值选择上下文中执行）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 } } )\n    MEASURE Sales[总] = SUM ( Sales[Amount] )\nEVALUATE\n    ROW ( \"选中\", ISSELECTEDMEASURE ( [总] ) )",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "ISSTRING",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断给定值是否为文本字符串类型。",
    "params": "ISSTRING ( <Value> )",
    "example": "",
    "docs": "https://dax.guide/isstring/"
  },
  {
    "name": "ISSUBTOTAL",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "判断当前行是否为汇总结果中的小计行。",
    "params": "ISSUBTOTAL ( <ColumnName> )",
    "example": "-- 判断当前行是否为某列的小计行\nEVALUATE\n    ROW ( \"说明\", \"ISSUBTOTAL 用于识别汇总行\" )",
    "docs": "https://dax.guide/issubtotal/",
    "examples": [
      {
        "code": "-- 判断当前行是否为某列的小计行\nEVALUATE\n    ROW ( \"说明\", \"ISSUBTOTAL 用于识别汇总行\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LAST",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "返回按窗口排序后当前分区中最后一行的标量值。",
    "params": "LAST ( <Column> [, <Axis>] [, <OrderBy>] [, <Blanks>] [, <Reset>] )",
    "example": "",
    "docs": "https://dax.guide/last/"
  },
  {
    "name": "LASTNONBLANKVALUE",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回按序排列的最后一个非空值所对应的表达式结果。",
    "params": "LASTNONBLANKVALUE ( <ColumnName>, <Expression> )",
    "example": "-- 按日期顺序返回最后一个有销售额的日期对应的金额\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Date\", DATETIME, \"Amount\", INTEGER,\n            { { \"2024-01-01\", BLANK () }, { \"2024-01-02\", 100 }, { \"2024-01-03\", 200 } }\n        )\nEVALUATE\n    ROW ( \"末非空\", LASTNONBLANKVALUE ( Sales[Date], SUM ( Sales[Amount] ) ) )",
    "docs": "https://dax.guide/lastnonblankvalue/",
    "examples": [
      {
        "code": "-- 按日期顺序返回最后一个有销售额的日期对应的金额\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Date\", DATETIME, \"Amount\", INTEGER,\n            { { \"2024-01-01\", BLANK () }, { \"2024-01-02\", 100 }, { \"2024-01-03\", 200 } }\n        )\nEVALUATE\n    ROW ( \"末非空\", LASTNONBLANKVALUE ( Sales[Date], SUM ( Sales[Amount] ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LINEST",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "对已知数组做线性回归并返回斜率、截距等统计值。",
    "params": "LINEST ( <ColumnY>, <ColumnX> [, <ColumnX> [, … ] ] [, <Const>] )",
    "example": "-- 对 X/Y 两列做线性回归，返回斜率、截距、R² 等统计量\nDEFINE\n    TABLE T =\n        DATATABLE ( \"X\", DOUBLE, \"Y\", DOUBLE, { { 1, 2 }, { 2, 3 }, { 3, 5 }, { 4, 6 }, { 5, 8 } } )\nEVALUATE\n    LINEST ( T[X], T[Y] )",
    "docs": "https://dax.guide/linest/",
    "examples": [
      {
        "code": "-- 对 X/Y 两列做线性回归，返回斜率、截距、R² 等统计量\nDEFINE\n    TABLE T =\n        DATATABLE ( \"X\", DOUBLE, \"Y\", DOUBLE, { { 1, 2 }, { 2, 3 }, { 3, 5 }, { 4, 6 }, { 5, 8 } } )\nEVALUATE\n    LINEST ( T[X], T[Y] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LINESTX",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "对表数据做线性回归并返回回归统计信息数组。",
    "params": "LINESTX ( <Table>, <ExpressionY>, <ExpressionX> [, <ExpressionX> [, … ] ] [, <Const>] )",
    "example": "-- 在表表达式上对 X/Y 两列做线性回归\nDEFINE\n    TABLE T =\n        DATATABLE ( \"X\", DOUBLE, \"Y\", DOUBLE, { { 1, 2 }, { 2, 3 }, { 3, 5 }, { 4, 6 }, { 5, 8 } } )\nEVALUATE\n    LINESTX ( T, T[X], T[Y] )",
    "docs": "https://dax.guide/linestx/",
    "examples": [
      {
        "code": "-- 在表表达式上对 X/Y 两列做线性回归\nDEFINE\n    TABLE T =\n        DATATABLE ( \"X\", DOUBLE, \"Y\", DOUBLE, { { 1, 2 }, { 2, 3 }, { 3, 5 }, { 4, 6 }, { 5, 8 } } )\nEVALUATE\n    LINESTX ( T, T[X], T[Y] )",
        "tryit": null
      }
    ]
  },
  {
    "name": "LOOKUP",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "在表中按匹配列查找对应行并返回目标表达式值。",
    "params": "LOOKUP ( <Result_ColumnOrExpression>, <Search_Column>, <Search_Value> [, <Search_Column>, <Search_Value> [, … ] ] [, <AssociatedColumnsBehavior>] )",
    "example": "",
    "docs": "https://dax.guide/lookup/"
  },
  {
    "name": "LOOKUPWITHTOTALS",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "类似 LOOKUP，但会在总计行上查找合计结果。",
    "params": "LOOKUPWITHTOTALS ( <Result_ColumnOrExpression>, <Search_Column>, <Search_Value> [, <Search_Column>, <Search_Value> [, … ] ] )",
    "example": "-- 查找目标值，明细缺失时回退到总计行\nEVALUATE\n    ROW ( \"说明\", \"LOOKUPWITHTOTALS 在明细缺失时取总计\" )",
    "docs": "https://dax.guide/lookupwithtotals/",
    "examples": [
      {
        "code": "-- 查找目标值，明细缺失时回退到总计行\nEVALUATE\n    ROW ( \"说明\", \"LOOKUPWITHTOTALS 在明细缺失时取总计\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MATCHBY",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "为窗口与索引函数指定用于匹配分区的列。",
    "params": "MATCHBY ( [<MatchBy_ColumnName> [, <MatchBy_ColumnName> [, … ] ] ] )",
    "example": "",
    "docs": "https://dax.guide/matchby/"
  },
  {
    "name": "MAXA",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回列的最大值，文本与逻辑值也参与比较。",
    "params": "MAXA ( <ColumnName> )",
    "example": "-- 忽略空值后取最大值（文本/数值混合列也适用）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 1 }, { 2 }, { BLANK () } } )\nEVALUATE\n    ROW ( \"maxa\", MAXA ( Sales[Amount] ) )",
    "docs": "https://dax.guide/maxa/",
    "examples": [
      {
        "code": "-- 忽略空值后取最大值（文本/数值混合列也适用）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 1 }, { 2 }, { BLANK () } } )\nEVALUATE\n    ROW ( \"maxa\", MAXA ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MDURATION",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算证券在给定收益率下的修正久期。",
    "params": "MDURATION ( <Settlement>, <Maturity>, <Coupon>, <Yld>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/mduration/"
  },
  {
    "name": "MINA",
    "category": "Aggregation",
    "group": "聚合函数",
    "isNew": false,
    "description": "返回列的最小值，文本与逻辑值也参与比较。",
    "params": "MINA ( <ColumnName> )",
    "example": "-- 忽略空值后取最小值（文本/数值混合列也适用）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 1 }, { 2 }, { BLANK () } } )\nEVALUATE\n    ROW ( \"mina\", MINA ( Sales[Amount] ) )",
    "docs": "https://dax.guide/mina/",
    "examples": [
      {
        "code": "-- 忽略空值后取最小值（文本/数值混合列也适用）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 1 }, { 2 }, { BLANK () } } )\nEVALUATE\n    ROW ( \"mina\", MINA ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "MOVINGAVERAGE",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "计算按序排列时指定窗口范围内的移动平均值。",
    "params": "MOVINGAVERAGE ( <Column>, <WindowSize> [, <IncludeCurrent>] [, <Axis>] [, <OrderBy>] [, <Blanks>] [, <Reset>] )",
    "example": "",
    "docs": "https://dax.guide/movingaverage/"
  },
  {
    "name": "MROUND",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "将数值四舍五入到最接近指定倍数的整数。",
    "params": "MROUND ( <Number>, <Multiple> )",
    "example": "-- 将数值按指定倍数四舍五入\nEVALUATE\n    ROW ( \"舍入\", MROUND ( 17, 5 ) )",
    "docs": "https://dax.guide/mround/",
    "examples": [
      {
        "code": "-- 将数值按指定倍数四舍五入\nEVALUATE\n    ROW ( \"舍入\", MROUND ( 17, 5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NAMEOF",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "返回列或表在模型中的限定名称字符串。",
    "params": "NAMEOF ( <Value> [, <Component>] [, <Escaped>] )",
    "example": "-- 返回列的内部名称（含表限定符）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 } } )\nEVALUATE\n    ROW ( \"列名\", NAMEOF ( Sales[Amount] ) )",
    "docs": "https://dax.guide/nameof/",
    "examples": [
      {
        "code": "-- 返回列的内部名称（含表限定符）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 } } )\nEVALUATE\n    ROW ( \"列名\", NAMEOF ( Sales[Amount] ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NATURALJOINUSAGE",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "返回查询中自然连接使用情况的内部统计信息。",
    "params": "NATURALJOINUSAGE ( <Expression> )",
    "example": "",
    "docs": "https://dax.guide/naturaljoinusage/"
  },
  {
    "name": "NETWORKDAYS",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回两个日期之间（不含周末）的工作日天数。",
    "params": "NETWORKDAYS ( <start_date>, <end_date> [, <weekend>] [, <holidays>] )",
    "example": "-- 计算两个日期之间的工作日天数\nEVALUATE\n    ROW ( \"工作日\", NETWORKDAYS ( DATE ( 2024, 1, 1 ), DATE ( 2024, 1, 31 ) ) )",
    "docs": "https://dax.guide/networkdays/",
    "examples": [
      {
        "code": "-- 计算两个日期之间的工作日天数\nEVALUATE\n    ROW ( \"工作日\", NETWORKDAYS ( DATE ( 2024, 1, 1 ), DATE ( 2024, 1, 31 ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NEXT",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "返回窗口中按排序位于当前行之后的下一行值。",
    "params": "NEXT ( <Column> [, <Steps>] [, <Axis>] [, <OrderBy>] [, <Blanks>] [, <Reset>] )",
    "example": "",
    "docs": "https://dax.guide/next/"
  },
  {
    "name": "NEXTWEEK",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "将给定日期向后移动到下一周的同一星期几。",
    "params": "NEXTWEEK ( <Calendar> )",
    "example": "",
    "docs": "https://dax.guide/nextweek/"
  },
  {
    "name": "NOMINAL",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "将有效年利率转换回对应的名义年利率。",
    "params": "NOMINAL ( <Effect_rate>, <Npery> )",
    "example": "",
    "docs": "https://dax.guide/nominal/"
  },
  {
    "name": "NONFILTER",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "从筛选上下文移除指定列的筛选影响（查询修饰符）。",
    "params": "NONFILTER ( <TableExpression> )",
    "example": "",
    "docs": "https://dax.guide/nonfilter/"
  },
  {
    "name": "NONVISUAL",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "标记某列仅用于分组而不计入视觉总计。",
    "params": "NONVISUAL ( <Expression> )",
    "example": "-- 用于在计算中排除视觉筛选、仅保留报表筛选\n-- NONVISUAL ( 表表达式 )\nEVALUATE\n    ROW ( \"说明\", \"常用于“占总体百分比”计算\" )",
    "docs": "https://dax.guide/nonvisual/",
    "examples": [
      {
        "code": "-- 用于在计算中排除视觉筛选、仅保留报表筛选\n-- NONVISUAL ( 表表达式 )\nEVALUATE\n    ROW ( \"说明\", \"常用于“占总体百分比”计算\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "NPER",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回在固定利率与每期付款下投资所需的期数。",
    "params": "NPER ( <Rate>, <Pmt>, <Pv> [, <Fv>] [, <Type>] )",
    "example": "",
    "docs": "https://dax.guide/nper/"
  },
  {
    "name": "ODD",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "判断数值是否为奇数，常用于奇期金融计算场景。",
    "params": "ODD ( <Number> )",
    "example": "-- 向上取整到最接近的奇数\nEVALUATE\n    ROW ( \"奇数\", ODD ( 2 ) )",
    "docs": "https://dax.guide/odd/",
    "examples": [
      {
        "code": "-- 向上取整到最接近的奇数\nEVALUATE\n    ROW ( \"奇数\", ODD ( 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ODDFPRICE",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算首息期天数异常（非整期）的证券价格。",
    "params": "ODDFPRICE ( <Settlement>, <Maturity>, <Issue>, <First_coupon>, <Rate>, <Yld>, <Redemption>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/oddfprice/"
  },
  {
    "name": "ODDFYIELD",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算首息期天数异常的证券收益率。",
    "params": "ODDFYIELD ( <Settlement>, <Maturity>, <Issue>, <First_coupon>, <Rate>, <Pr>, <Redemption>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/oddfyield/"
  },
  {
    "name": "PDURATION",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回投资增长到目标值所需的期数。",
    "params": "PDURATION ( <Rate>, <Pv>, <Fv> )",
    "example": "",
    "docs": "https://dax.guide/pduration/"
  },
  {
    "name": "PERCENTILE.INC",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "按包含法返回数据集中指定百分位的数值。",
    "params": "PERCENTILE.INC ( <Column>, <K> )",
    "example": "-- 计算金额列的 50% 分位数（INC 包含端点）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 1 }, { 2 }, { 3 }, { 4 }, { 5 } } )\nEVALUATE\n    ROW ( \"p50\", PERCENTILE.INC ( Sales[Amount], 0.5 ) )",
    "docs": "https://dax.guide/percentile-inc/",
    "examples": [
      {
        "code": "-- 计算金额列的 50% 分位数（INC 包含端点）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 1 }, { 2 }, { 3 }, { 4 }, { 5 } } )\nEVALUATE\n    ROW ( \"p50\", PERCENTILE.INC ( Sales[Amount], 0.5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PERCENTILEX.INC",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "对表按包含法计算指定百分位的表达式值。",
    "params": "PERCENTILEX.INC ( <Table>, <Expression>, <K> )",
    "example": "-- 基于表逐行表达式计算 50% 分位数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 1 }, { 2 }, { 3 }, { 4 }, { 5 } } )\nEVALUATE\n    ROW ( \"p50\", PERCENTILEX.INC ( Sales, Sales[Amount], 0.5 ) )",
    "docs": "https://dax.guide/percentilex-inc/",
    "examples": [
      {
        "code": "-- 基于表逐行表达式计算 50% 分位数\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 1 }, { 2 }, { 3 }, { 4 }, { 5 } } )\nEVALUATE\n    ROW ( \"p50\", PERCENTILEX.INC ( Sales, Sales[Amount], 0.5 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PERMUT",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回从总数中选取若干对象的排列（顺序）数。",
    "params": "PERMUT ( <Number>, <Number_chosen> )",
    "example": "-- 计算从 5 个中取 2 个的排列数\nEVALUATE\n    ROW ( \"排列数\", PERMUT ( 5, 2 ) )",
    "docs": "https://dax.guide/permut/",
    "examples": [
      {
        "code": "-- 计算从 5 个中取 2 个的排列数\nEVALUATE\n    ROW ( \"排列数\", PERMUT ( 5, 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "PPMT",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回贷款在指定计息期内应偿还的本金部分。",
    "params": "PPMT ( <Rate>, <Per>, <Nper>, <Pv> [, <Fv>] [, <Type>] )",
    "example": "",
    "docs": "https://dax.guide/ppmt/"
  },
  {
    "name": "PREVIOUS",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "返回窗口中按排序位于当前行之前的上一行值。",
    "params": "PREVIOUS ( <Column> [, <Steps>] [, <Axis>] [, <OrderBy>] [, <Blanks>] [, <Reset>] )",
    "example": "",
    "docs": "https://dax.guide/previous/"
  },
  {
    "name": "PREVIOUSWEEK",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "将给定日期向前移动到上一周的同一星期几。",
    "params": "PREVIOUSWEEK ( <Calendar> )",
    "example": "",
    "docs": "https://dax.guide/previousweek/"
  },
  {
    "name": "PRICE",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算按固定周期付息的证券每百元面值价格。",
    "params": "PRICE ( <Settlement>, <Maturity>, <Rate>, <Yld>, <Redemption>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/price/"
  },
  {
    "name": "PRICEDISC",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算折价发行、到期还本的证券价格。",
    "params": "PRICEDISC ( <Settlement>, <Maturity>, <Discount>, <Redemption> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/pricedisc/"
  },
  {
    "name": "PRICEMAT",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算仅在到期日付息的证券价格。",
    "params": "PRICEMAT ( <Settlement>, <Maturity>, <Issue>, <Rate>, <Yld> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/pricemat/"
  },
  {
    "name": "PRIVACY",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "控制查询执行时数据隐私级别信息的保留方式。",
    "params": "",
    "example": "",
    "docs": "https://dax.guide/privacy/"
  },
  {
    "name": "QUARTER",
    "category": "Date and Time",
    "group": "日期和时间函数",
    "isNew": false,
    "description": "返回给定日期所属的季度编号（1 至 4）。",
    "params": "QUARTER ( <Date> )",
    "example": "-- 返回日期所在的季度序号（1-4）\nEVALUATE\n    ROW ( \"季度\", QUARTER ( DATE ( 2024, 5, 1 ) ) )",
    "docs": "https://dax.guide/quarter/",
    "examples": [
      {
        "code": "-- 返回日期所在的季度序号（1-4）\nEVALUATE\n    ROW ( \"季度\", QUARTER ( DATE ( 2024, 5, 1 ) ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "RADIANS",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "将角度值由度数转换为弧度。",
    "params": "RADIANS ( <Number> )",
    "example": "-- 将角度转换为弧度\nEVALUATE\n    ROW ( \"弧度\", RADIANS ( 180 ) )",
    "docs": "https://dax.guide/radians/",
    "examples": [
      {
        "code": "-- 将角度转换为弧度\nEVALUATE\n    ROW ( \"弧度\", RADIANS ( 180 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "RAND",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回介于 0（含）与 1（不含）之间的随机小数。",
    "params": "RAND ( )",
    "example": "-- 返回一个 0 到 1 之间的随机数\nEVALUATE\n    ROW ( \"随机\", RAND ( ) )",
    "docs": "https://dax.guide/rand/",
    "examples": [
      {
        "code": "-- 返回一个 0 到 1 之间的随机数\nEVALUATE\n    ROW ( \"随机\", RAND ( ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "RANDBETWEEN",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回介于指定上下限之间的随机整数。",
    "params": "RANDBETWEEN ( <Bottom>, <Top> )",
    "example": "-- 返回 1 到 100 之间的随机整数\nEVALUATE\n    ROW ( \"随机整数\", RANDBETWEEN ( 1, 100 ) )",
    "docs": "https://dax.guide/randbetween/",
    "examples": [
      {
        "code": "-- 返回 1 到 100 之间的随机整数\nEVALUATE\n    ROW ( \"随机整数\", RANDBETWEEN ( 1, 100 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "RECEIVED",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回完全投资型证券到期时被收回的本息总额。",
    "params": "RECEIVED ( <Settlement>, <Maturity>, <Investment>, <Discount> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/received/"
  },
  {
    "name": "ROLLUPGROUP",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "在汇总结果中定义额外的小计分组层级。",
    "params": "ROLLUPGROUP ( <GroupBy_ColumnName> [, <GroupBy_ColumnName> [, … ] ] )",
    "example": "-- 将多个分组列视为一个整体进行小计\nEVALUATE\n    ROW ( \"说明\", \"ROLLUPGROUP 配合 ROLLUP 使用\" )",
    "docs": "https://dax.guide/rollupgroup/",
    "examples": [
      {
        "code": "-- 将多个分组列视为一个整体进行小计\nEVALUATE\n    ROW ( \"说明\", \"ROLLUPGROUP 配合 ROLLUP 使用\" )",
        "tryit": null
      }
    ]
  },
  {
    "name": "ROLLUPISSUBTOTAL",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "配合 ROLLUPGROUP 判断当前行是否为小计。",
    "params": "ROLLUPISSUBTOTAL ( [<GrandtotalFilter>], <GroupBy_ColumnName>, <IsSubtotal_ColumnName> [, [<GroupLevelFilter>] [, <GroupBy_ColumnName>, <IsSubtotal_ColumnName> [, [<GroupLevelFilter>] [, … ] ] ] ] )",
    "example": "-- 用 ADDMISSINGITEMS + ROLLUPISSUBTOTAL 为分组添加小计标记（需在支持该组合的数据集上执行）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    ADDMISSINGITEMS (\n        Sales[Category],\n        SUMMARIZE ( Sales, Sales[Category], \"金额\", SUM ( Sales[Amount] ) ),\n        ROLLUPISSUBTOTAL ( \"是否小计\", Sales[Category], Sales[Category] )\n    )",
    "docs": "https://dax.guide/rollupissubtotal/",
    "examples": [
      {
        "code": "-- 用 ADDMISSINGITEMS + ROLLUPISSUBTOTAL 为分组添加小计标记（需在支持该组合的数据集上执行）\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Category\", STRING, \"Amount\", INTEGER,\n            { { \"数码\", 100 }, { \"家电\", 200 }, { \"家电\", 300 } }\n        )\nEVALUATE\n    ADDMISSINGITEMS (\n        Sales[Category],\n        SUMMARIZE ( Sales, Sales[Category], \"金额\", SUM ( Sales[Amount] ) ),\n        ROLLUPISSUBTOTAL ( \"是否小计\", Sales[Category], Sales[Category] )\n    )",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "RRI",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "返回使投资达到目标值所需的实际等效利率。",
    "params": "RRI ( <Nper>, <Pv>, <Fv> )",
    "example": "",
    "docs": "https://dax.guide/rri/"
  },
  {
    "name": "RUNNINGSUM",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "按指定排序对表达式结果做逐步累计求和。",
    "params": "RUNNINGSUM ( <Column> [, <Axis>] [, <OrderBy>] [, <Blanks>] [, <Reset>] )",
    "example": "",
    "docs": "https://dax.guide/runningsum/"
  },
  {
    "name": "SAMPLE",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "从表中随机抽取指定数量的行作为样本。",
    "params": "SAMPLE ( <Size>, <Table>, <OrderBy> [, [<Order>] [, <OrderBy> [, [<Order>] [, … ] ] ] ] )",
    "example": "-- 按金额降序抽取 2 个样本行\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Product\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\nEVALUATE\n    SAMPLE ( 2, Sales, Sales[Amount], DESC )",
    "docs": "https://dax.guide/sample/",
    "examples": [
      {
        "code": "-- 按金额降序抽取 2 个样本行\nDEFINE\n    TABLE Sales =\n        DATATABLE (\n            \"Product\", STRING, \"Amount\", INTEGER,\n            { { \"手机\", 100 }, { \"电脑\", 200 }, { \"耳机\", 300 }, { \"平板\", 400 } }\n        )\nEVALUATE\n    SAMPLE ( 2, Sales, Sales[Amount], DESC )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SAMPLEAXISWITHLOCALMINMAX",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "为图表抽样返回含局部最值的轴数据点。",
    "params": "SAMPLEAXISWITHLOCALMINMAX ( <Size>, <Table>, <Axis>, <Measure> [, <Measure> [, … ] ], <MinResolution> [, <DynamicSeries> [, <DynamicSeries> [, … ] ] [, <DynamicSeriesSelectionCriteria>] [, <DynamicSeriesSelectionOrder>] [, <MaxResolution>] [, <MaxDynamicSeries>] [, <MaxIterations>] )",
    "example": "",
    "docs": "https://dax.guide/sampleaxiswithlocalminmax/"
  },
  {
    "name": "SAMPLECARTESIANPOINTSBYCOVER",
    "category": "Other",
    "group": "其他函数",
    "isNew": false,
    "description": "按覆盖规则抽取笛卡尔坐标采样点供图形渲染。",
    "params": "SAMPLECARTESIANPOINTSBYCOVER ( <Size>, <Table>, <XAxis>, <YAxis> [, <Radius>] [, <MaxMinRatio>] [, <MaxBlankRatio>] )",
    "example": "",
    "docs": "https://dax.guide/samplecartesianpointsbycover/"
  },
  {
    "name": "SELECTEDMEASURE",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "在计算项中返回用户当前所选用的度量值引用。",
    "params": "SELECTEDMEASURE ( )",
    "example": "-- 返回当前选中的度量值本身（需配合字段参数在度量值选择上下文中执行）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 } } )\n    MEASURE Sales[总] = SUM ( Sales[Amount] )\nEVALUATE\n    ROW ( \"选中度量\", SELECTEDMEASURE () )",
    "docs": "https://dax.guide/selectedmeasure/",
    "examples": [
      {
        "code": "-- 返回当前选中的度量值本身（需配合字段参数在度量值选择上下文中执行）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 } } )\n    MEASURE Sales[总] = SUM ( Sales[Amount] )\nEVALUATE\n    ROW ( \"选中度量\", SELECTEDMEASURE () )",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "SELECTEDMEASUREFORMATSTRING",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "返回当前所选度量值的格式字符串。",
    "params": "SELECTEDMEASUREFORMATSTRING ( )",
    "example": "-- 返回当前选中度量值的格式字符串（需配合字段参数在度量值选择上下文中执行）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 } } )\n    MEASURE Sales[总] = SUM ( Sales[Amount] )\nEVALUATE\n    ROW ( \"格式串\", SELECTEDMEASUREFORMATSTRING () )",
    "docs": "https://dax.guide/selectedmeasureformatstring/",
    "examples": [
      {
        "code": "-- 返回当前选中度量值的格式字符串（需配合字段参数在度量值选择上下文中执行）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 } } )\n    MEASURE Sales[总] = SUM ( Sales[Amount] )\nEVALUATE\n    ROW ( \"格式串\", SELECTEDMEASUREFORMATSTRING () )",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "SELECTEDMEASURENAME",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "返回当前所选度量值的名称文本。",
    "params": "SELECTEDMEASURENAME ( )",
    "example": "-- 返回当前选中度量值的名称（需配合字段参数在度量值选择上下文中执行）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 } } )\n    MEASURE Sales[总] = SUM ( Sales[Amount] )\nEVALUATE\n    ROW ( \"名称\", SELECTEDMEASURENAME () )",
    "docs": "https://dax.guide/selectedmeasurename/",
    "examples": [
      {
        "code": "-- 返回当前选中度量值的名称（需配合字段参数在度量值选择上下文中执行）\nDEFINE\n    TABLE Sales = DATATABLE ( \"Amount\", INTEGER, { { 100 }, { 200 } } )\n    MEASURE Sales[总] = SUM ( Sales[Amount] )\nEVALUATE\n    ROW ( \"名称\", SELECTEDMEASURENAME () )",
        "tryit": null,
        "runnable": false
      }
    ]
  },
  {
    "name": "SHADOWCLUSTER",
    "category": "Filter",
    "group": "筛选器函数",
    "isNew": false,
    "description": "为视觉聚合返回阴影聚类的采样点信息。",
    "params": "SHADOWCLUSTER ( <TableExpression> )",
    "example": "",
    "docs": "https://dax.guide/shadowcluster/"
  },
  {
    "name": "SINH",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数值的双曲正弦值。",
    "params": "SINH ( <Number> )",
    "example": "-- 计算双曲正弦值\nEVALUATE\n    ROW ( \"双曲正弦\", SINH ( 0 ) )",
    "docs": "https://dax.guide/sinh/",
    "examples": [
      {
        "code": "-- 计算双曲正弦值\nEVALUATE\n    ROW ( \"双曲正弦\", SINH ( 0 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "SQRTPI",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数值乘以 π 之后的平方根。",
    "params": "SQRTPI ( <Number> )",
    "example": "-- 计算 (π × 数值) 的平方根\nEVALUATE\n    ROW ( \"值\", SQRTPI ( 2 ) )",
    "docs": "https://dax.guide/sqrtpi/",
    "examples": [
      {
        "code": "-- 计算 (π × 数值) 的平方根\nEVALUATE\n    ROW ( \"值\", SQRTPI ( 2 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "STARTOFWEEK",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "返回包含给定日期的那一周的起始日期。",
    "params": "STARTOFWEEK ( <Calendar> )",
    "example": "",
    "docs": "https://dax.guide/startofweek/"
  },
  {
    "name": "TABLEOF",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "返回与某列或表达式相关联的表对象引用。",
    "params": "TABLEOF ( <Reference> )",
    "example": "",
    "docs": "https://dax.guide/tableof/"
  },
  {
    "name": "TANH",
    "category": "Math and Trig",
    "group": "数学和三角函数",
    "isNew": false,
    "description": "返回数值的双曲正切值。",
    "params": "TANH ( <Number> )",
    "example": "-- 计算双曲正切值\nEVALUATE\n    ROW ( \"双曲正切\", TANH ( 0 ) )",
    "docs": "https://dax.guide/tanh/",
    "examples": [
      {
        "code": "-- 计算双曲正切值\nEVALUATE\n    ROW ( \"双曲正切\", TANH ( 0 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TBILLEQ",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算国库券按面值折算的等价债券收益率。",
    "params": "TBILLEQ ( <Settlement>, <Maturity>, <Discount> )",
    "example": "",
    "docs": "https://dax.guide/tbilleq/"
  },
  {
    "name": "TBILLPRICE",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算折价发行的短期国库券价格。",
    "params": "TBILLPRICE ( <Settlement>, <Maturity>, <Discount> )",
    "example": "",
    "docs": "https://dax.guide/tbillprice/"
  },
  {
    "name": "TBILLYIELD",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算短期国库券的收益率。",
    "params": "TBILLYIELD ( <Settlement>, <Maturity>, <Pr> )",
    "example": "",
    "docs": "https://dax.guide/tbillyield/"
  },
  {
    "name": "T.DIST",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回学生 t 分布左尾（单尾）的累积概率。",
    "params": "T.DIST ( <X>, <Deg_freedom>, <Cumulative> )",
    "example": "-- 计算学生 t 分布在 x=2、自由度=10 处的累积概率\nEVALUATE\n    ROW ( \"概率\", T.DIST ( 2, 10, TRUE ) )",
    "docs": "https://dax.guide/t-dist/",
    "examples": [
      {
        "code": "-- 计算学生 t 分布在 x=2、自由度=10 处的累积概率\nEVALUATE\n    ROW ( \"概率\", T.DIST ( 2, 10, TRUE ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "T.DIST.2T",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回学生 t 分布双尾的累积概率。",
    "params": "T.DIST.2T ( <X>, <Deg_freedom> )",
    "example": "-- 计算学生 t 分布的双尾概率\nEVALUATE\n    ROW ( \"双尾\", T.DIST.2T ( 2, 10 ) )",
    "docs": "https://dax.guide/t-dist-2t/",
    "examples": [
      {
        "code": "-- 计算学生 t 分布的双尾概率\nEVALUATE\n    ROW ( \"双尾\", T.DIST.2T ( 2, 10 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "T.DIST.RT",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回学生 t 分布右尾的累积概率。",
    "params": "T.DIST.RT ( <X>, <Deg_freedom> )",
    "example": "-- 计算学生 t 分布的右尾概率\nEVALUATE\n    ROW ( \"右尾\", T.DIST.RT ( 2, 10 ) )",
    "docs": "https://dax.guide/t-dist-rt/",
    "examples": [
      {
        "code": "-- 计算学生 t 分布的右尾概率\nEVALUATE\n    ROW ( \"右尾\", T.DIST.RT ( 2, 10 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "T.INV",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回学生 t 分布左尾概率对应的临界 t 值。",
    "params": "T.INV ( <Probability>, <Deg_freedom> )",
    "example": "-- 求学生 t 分布的 0.95 分位数\nEVALUATE\n    ROW ( \"分位\", T.INV ( 0.95, 10 ) )",
    "docs": "https://dax.guide/t-inv/",
    "examples": [
      {
        "code": "-- 求学生 t 分布的 0.95 分位数\nEVALUATE\n    ROW ( \"分位\", T.INV ( 0.95, 10 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "T.INV.2T",
    "category": "Statistical",
    "group": "统计函数",
    "isNew": false,
    "description": "返回学生 t 分布双尾概率对应的临界 t 值。",
    "params": "T.INV.2T ( <Probability>, <Deg_freedom> )",
    "example": "-- 求学生 t 分布双尾的 0.95 分位数\nEVALUATE\n    ROW ( \"分位\", T.INV.2T ( 0.95, 10 ) )",
    "docs": "https://dax.guide/t-inv-2t/",
    "examples": [
      {
        "code": "-- 求学生 t 分布双尾的 0.95 分位数\nEVALUATE\n    ROW ( \"分位\", T.INV.2T ( 0.95, 10 ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TOCSV",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "将表连同继承的筛选上下文转换为 CSV 文本。",
    "params": "TOCSV ( <Table> [, <MaxRows>] [, <Delimiter>] [, <IncludeHeaders>] )",
    "example": "-- 将表转换为 CSV 文本\nDEFINE\n    TABLE T = DATATABLE ( \"A\", STRING, \"B\", INTEGER, { { \"x\", 1 }, { \"y\", 2 } } )\nEVALUATE\n    ROW ( \"csv\", TOCSV ( T ) )",
    "docs": "https://dax.guide/tocsv/",
    "examples": [
      {
        "code": "-- 将表转换为 CSV 文本\nDEFINE\n    TABLE T = DATATABLE ( \"A\", STRING, \"B\", INTEGER, { { \"x\", 1 }, { \"y\", 2 } } )\nEVALUATE\n    ROW ( \"csv\", TOCSV ( T ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TOJSON",
    "category": "Text",
    "group": "文本函数",
    "isNew": false,
    "description": "将表转换为 JSON 格式的文本字符串。",
    "params": "TOJSON ( <Table> [, <MaxRows>] )",
    "example": "-- 将表转换为 JSON 文本\nDEFINE\n    TABLE T = DATATABLE ( \"A\", STRING, \"B\", INTEGER, { { \"x\", 1 }, { \"y\", 2 } } )\nEVALUATE\n    ROW ( \"json\", TOJSON ( T ) )",
    "docs": "https://dax.guide/tojson/",
    "examples": [
      {
        "code": "-- 将表转换为 JSON 文本\nDEFINE\n    TABLE T = DATATABLE ( \"A\", STRING, \"B\", INTEGER, { { \"x\", 1 }, { \"y\", 2 } } )\nEVALUATE\n    ROW ( \"json\", TOJSON ( T ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "TOPNPERLEVEL",
    "category": "Table Manipulation",
    "group": "表操作函数",
    "isNew": false,
    "description": "在每个层级结构中返回前 N 个排名靠前的子项。",
    "params": "TOPNPERLEVEL ( <Rows>, <Table>, <LevelsDefinition>, <NodesExpanded>, <LevelsBoundaries>, <RestartIndicatorColumnName> )",
    "example": "",
    "docs": "https://dax.guide/topnperlevel/"
  },
  {
    "name": "TOTALWTD",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算从本周起始日到当前日的周累计（WTD）值。",
    "params": "TOTALWTD ( <Expression>, <Calendar> [, <Filter>] )",
    "example": "",
    "docs": "https://dax.guide/totalwtd/"
  },
  {
    "name": "USERCULTURE",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "返回当前用户会话所使用的区域文化设置。",
    "params": "USERCULTURE ( )",
    "example": "-- 返回当前用户的区域文化设置（如 zh-CN）\nEVALUATE\n    ROW ( \"区域\", USERCULTURE ( ) )",
    "docs": "https://dax.guide/userculture/",
    "examples": [
      {
        "code": "-- 返回当前用户的区域文化设置（如 zh-CN）\nEVALUATE\n    ROW ( \"区域\", USERCULTURE ( ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "USERNAME",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "返回当前登录用户的域名加账户名称。",
    "params": "USERNAME ( )",
    "example": "-- 返回当前登录用户的名称\nEVALUATE\n    ROW ( \"用户\", USERNAME ( ) )",
    "docs": "https://dax.guide/username/",
    "examples": [
      {
        "code": "-- 返回当前登录用户的名称\nEVALUATE\n    ROW ( \"用户\", USERNAME ( ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "USEROBJECTID",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "返回当前用户在目录中的对象标识（OID）。",
    "params": "USEROBJECTID ( )",
    "example": "-- 返回当前用户的 Azure AD 对象 ID\nEVALUATE\n    ROW ( \"对象ID\", USEROBJECTID ( ) )",
    "docs": "https://dax.guide/userobjectid/",
    "examples": [
      {
        "code": "-- 返回当前用户的 Azure AD 对象 ID\nEVALUATE\n    ROW ( \"对象ID\", USEROBJECTID ( ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "USERPRINCIPALNAME",
    "category": "Information",
    "group": "信息函数",
    "isNew": false,
    "description": "返回当前用户的主用户名（UPN）字符串。",
    "params": "USERPRINCIPALNAME ( )",
    "example": "-- 返回当前用户的主账户名（UPN）\nEVALUATE\n    ROW ( \"UPN\", USERPRINCIPALNAME ( ) )",
    "docs": "https://dax.guide/userprincipalname/",
    "examples": [
      {
        "code": "-- 返回当前用户的主账户名（UPN）\nEVALUATE\n    ROW ( \"UPN\", USERPRINCIPALNAME ( ) )",
        "tryit": null
      }
    ]
  },
  {
    "name": "VDB",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "用余额递减法计算资产在指定期间内的折旧额。",
    "params": "VDB ( <Cost>, <Salvage>, <Life>, <Start_period>, <End_period> [, <Factor>] [, <No_switch>] )",
    "example": "",
    "docs": "https://dax.guide/vdb/"
  },
  {
    "name": "XIRR",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算一组不定期发生现金流的内部收益率。",
    "params": "XIRR ( <Table>, <Values>, <Dates> [, <Guess>] [, <AlternateResult>] )",
    "example": "",
    "docs": "https://dax.guide/xirr/"
  },
  {
    "name": "YIELD",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算按固定周期付息的证券收益率。",
    "params": "YIELD ( <Settlement>, <Maturity>, <Rate>, <Pr>, <Redemption>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/yield/"
  },
  {
    "name": "YIELDDISC",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算折价发行证券的年度收益率。",
    "params": "YIELDDISC ( <Settlement>, <Maturity>, <Pr>, <Redemption> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/yielddisc/"
  },
  {
    "name": "YIELDMAT",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算仅在到期日付息的证券收益率。",
    "params": "YIELDMAT ( <Settlement>, <Maturity>, <Issue>, <Rate>, <Pr> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/yieldmat/"
  },
  {
    "name": "ODDLPRICE",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算尾息期天数异常（非整期）的证券价格。",
    "params": "ODDLPRICE ( <Settlement>, <Maturity>, <Last_interest>, <Rate>, <Yld>, <Redemption>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/oddlprice/"
  },
  {
    "name": "ODDLYIELD",
    "category": "Financial",
    "group": "财务函数",
    "isNew": false,
    "description": "计算尾息期天数异常的证券收益率。",
    "params": "ODDLYIELD ( <Settlement>, <Maturity>, <Last_interest>, <Rate>, <Pr>, <Redemption>, <Frequency> [, <Basis>] )",
    "example": "",
    "docs": "https://dax.guide/oddlyield/"
  },
  {
    "name": "OPENINGBALANCEWEEK",
    "category": "Time Intelligence",
    "group": "时间智能函数",
    "isNew": false,
    "description": "计算当前周起始时点的期初余额值。",
    "params": "OPENINGBALANCEWEEK ( <Expression>, <Calendar> [, <Filter>] )",
    "example": "",
    "docs": "https://dax.guide/openingbalanceweek/"
  }
];

/*
 * DAX 示例美化：在「补全详情 / DAX 函数参考」中展示示例时按括号层级缩进，
 * 让多参数函数的示例读起来像真正的 DAX 代码。仅用于显示，不改变数据本身，
 * 也不影响补全插入的文本（插入仍用原始单行串）。
 * 支持字符串字面量（" 与 ' 包裹）、行注释 // 与 -- 及块注释，括号内的空格不计入结构。
 * 注意：-- 注释必须先于字符串/括号判断——DAX 的减法运算不会出现两个连续 - 后直接
 * 跟到行尾的情况（`a--b` 在 DAX 里也不是合法表达式），而 8 个内置示例的说明行
 * （如 `-- IGNORE ( 度量表达式 )`）含括号与引号，若不整行跳过会被误缩进成多行代码。
 */
window.formatDaxExample = function (src) {
  if (!src) return src;
  var IND = '    ';
  var out = '';
  var depth = 0;
  var lineStart = true;
  var parenStack = [];
  var i = 0, n = src.length;
  function ws() { var s = ''; for (var d = 0; d < depth; d++) s += IND; return s; }
  while (i < n) {
    var c = src[i], next = src[i + 1];
    // 行注释 --（先于字符串/括号判断：示例说明行内常含括号与引号）
    if (c === '-' && next === '-') {
      var dash = i; while (dash < n && src[dash] !== '\n') { out += src[dash]; dash++; }
      i = dash; lineStart = false; continue;
    }
    if (c === '"' || c === "'") {
      var q = c, j = i + 1; out += q;
      while (j < n) {
        out += src[j];
        if (src[j] === q) {
          if (src[j + 1] === q) { out += src[j + 1]; j += 2; continue; }
          break;
        }
        j++;
      }
      i = j + 1; lineStart = false; continue;
    }
    if (c === '/' && next === '/') {
      var k = i; while (k < n && src[k] !== '\n') { out += src[k]; k++; }
      i = k; lineStart = false; continue;
    }
    if (c === '/' && next === '*') {
      var m = i; while (m < n && !(src[m] === '*' && src[m + 1] === '/')) { out += src[m]; m++; }
      out += '*/'; i = m + 2; lineStart = false; continue;
    }
    if (c === '(') {
      out += '('; depth++;
      var p = i + 1; while (p < n && (src[p] === ' ' || src[p] === '\t')) p++;
      var empty = (p < n && src[p] === ')');
      parenStack.push(empty);
      if (!empty) { out += '\n' + ws(); lineStart = true; }
      i++; continue;
    }
    if (c === ')') {
      var wasEmpty = parenStack.length ? parenStack.pop() : false;
      if (depth > 0) depth--;
      if (wasEmpty) {
        out = out.replace(/\s+$/, '');
        out += ')';
      } else {
        if (!lineStart) { out = out.replace(/\s+$/, ''); out += '\n' + ws(); }
        out += ')';
      }
      lineStart = false; i++; continue;
    }
    if (c === ',') {
      out += ',';
      if (depth > 0) { out += '\n' + ws(); lineStart = true; }
      i++; continue;
    }
    if (c === '\n') {
      if (!lineStart) { out += '\n' + ws(); lineStart = true; }
      i++; continue;
    }
    if (c === ' ' || c === '\t') {
      if (!lineStart && out.length && !/\s$/.test(out)) out += ' ';
      i++; continue;
    }
    out += c; lineStart = false; i++;
  }
  return out.replace(/\n[ \t]*\n/g, '\n').replace(/[ \t]+$/gm, '').trim();
};
