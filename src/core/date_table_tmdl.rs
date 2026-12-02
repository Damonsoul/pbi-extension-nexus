//! 标准日期表 TMDL 模板，等价于 Python 版 tom_handler.create_date_table。
//! {s_year} / {e_year_expr} 由调用方替换。

pub const DATE_TABLE_TMDL: &str = r#"
table Date
	lineageTag: 33362022-6583-4323-ab03-d1a46a138a6f
	dataCategory: Time

	measure _ShowValueForDates = ```
			VAR __LastDateWithData = TODAY()
			VAR __FirstDateVisible = MIN ( 'Date'[Date] )
			VAR __Result = __FirstDateVisible <= __LastDateWithData
			RETURN
			    __Result
			```
		isHidden
		displayFolder: Hidden Time Intelligence
		lineageTag: c25f963d-f987-43d1-8994-a85fb1744f88
		annotation SQLBI_Template = TimeIntelligence
		annotation SQLBI_TimeIntelligence = Standard
		annotation SQLBI_CalendarType = Calendar

	column Date
		isKey
		formatString: yyyy/m/d
		lineageTag: 44750fb0-50de-4d2e-b454-5e68c8c67f53
		dataCategory: PaddedDateTableDates
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Date]
		columnOrigin: DateAutoTemplate.Date
		annotation SQLBI_AttributeTypes = Date

	column 'Date With Current'
		lineageTag: 112c79cf-6045-4978-877f-64e255c73cad
		dataCategory: Date
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Date With Current]
		sortByColumn: Date
		columnOrigin: DateAutoTemplate.'Date With Current'

	column Year
		lineageTag: 2fabf762-c0d3-4484-b6de-68aa4418981b
		dataCategory: Years
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Year]
		columnOrigin: DateAutoTemplate.Year

	column 'Year Quarter Number'
		isHidden
		lineageTag: 2ccccf97-c117-4101-9364-b9780332e18e
		dataCategory: Quarters
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Year Quarter Number]
		columnOrigin: DateAutoTemplate.'Year Quarter Number'

	column 'Year Quarter'
		lineageTag: 8541911e-27e2-4fc5-89f9-885188698554
		dataCategory: Quarters
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Year Quarter]
		sortByColumn: 'Year Quarter Number'
		columnOrigin: DateAutoTemplate.'Year Quarter'

	column 'Year Quarter With Current'
		lineageTag: 9e4a61c4-e546-44b5-b409-0a6de13ca108
		dataCategory: Months
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Year Quarter With Current]
		sortByColumn: 'Year Month Number'
		columnOrigin: DateAutoTemplate.'Year Quarter With Current'

	column Quarter
		lineageTag: c1e7516d-cbad-4eed-b100-ae3886252a2b
		dataCategory: QuarterOfYear
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Quarter]
		columnOrigin: DateAutoTemplate.Quarter

	column 'Year Month'
		formatString: yyyy年m月
		lineageTag: 610b2678-c776-47d4-b104-59703771bf39
		dataCategory: Months
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Year Month]
		sortByColumn: 'Year Month Number'
		columnOrigin: DateAutoTemplate.'Year Month'

	column 'Year Month With Current'
		lineageTag: 9adffe93-48ed-4212-8d0e-be9cd9ed6d5d
		dataCategory: Months
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Year Month With Current]
		sortByColumn: 'Year Month Number'
		columnOrigin: DateAutoTemplate.'Year Month With Current'

	column 'Year Month Number'
		isHidden
		lineageTag: bde5e730-95f5-4749-802e-8b98af691350
		dataCategory: Months
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Year Month Number]
		columnOrigin: DateAutoTemplate.'Year Month Number'

	column Month
		lineageTag: a61bd61c-3710-4818-8b31-8d142a491dc6
		dataCategory: MonthOfYear
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Month]
		sortByColumn: 'Month Number'
		columnOrigin: DateAutoTemplate.Month

	column 'Month Number'
		isHidden
		lineageTag: 6468225c-c92a-4c69-84cc-bbf63f44a4c6
		dataCategory: MonthOfYear
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Month Number]
		columnOrigin: DateAutoTemplate.'Month Number'

	column 'Day of Week Number'
		isHidden
		lineageTag: a91a7bb9-3c70-4d7c-a890-445113e58718
		dataCategory: DayOfWeek
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Day of Week Number]
		columnOrigin: DateAutoTemplate.'Day of Week Number'
		annotation SQLBI_AttributeTypes = DayOfWeek
		annotation SQLBI_FilterSafe = True

	column 'Day of Week'
		lineageTag: e195c8b9-ef79-467a-92c8-e0acb978a0d8
		dataCategory: DayOfWeek
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[Day of Week]
		sortByColumn: 'Day of Week Number'
		columnOrigin: DateAutoTemplate.'Day of Week'
		annotation SQLBI_FilterSafe = True

	column DateWithTransactions
		isHidden
		lineageTag: 9a2bbe5a-3ce5-497b-a609-93f6a35c1312
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[DateWithTransactions]
		columnOrigin: DateAutoTemplate.DateWithTransactions
		annotation SQLBI_AttributeTypes = DateDuration

	column IsHisDate
		lineageTag: b19fa8c6-5964-4d6d-b6a9-3371e7dbd170
		summarizeBy: none
		isNameInferred
		sourceColumn: DateAutoTemplate[IsHisDate]
		columnOrigin: DateAutoTemplate.IsHisDate

	hierarchy Calendar
		lineageTag: 9c9c29d8-37c1-409b-ab2f-c40e703b4f2e
		level Year
			lineageTag: 57f5c1a0-f4a0-40af-a52a-5e011006369c
			column: Year
		level Month
			lineageTag: 2f153659-f6c7-43cc-bf3c-70de2e210370
			column: 'Year Month'
		level Date
			lineageTag: bdd191e8-a494-42dd-be6c-59abd449f742
			column: Date

	partition Date = calculated
		mode: import
		source = DateAutoTemplate

	annotation SQLBI_Template = Dates
	annotation SQLBI_TemplateTable = Date
	annotation SQLBI_CalendarType = Calendar

table DateAutoTemplate
	isHidden
	lineageTag: 47e584b4-4dd3-4fe3-b0c6-6f1f1c093a31
	dataCategory: Time

	column Date
		isHidden
		isKey
		formatString: yyyy/m/d
		lineageTag: 695ea2ea-6ac6-43dd-9201-4526cad124dc
		dataCategory: PaddedDateTableDates
		summarizeBy: none
		isNameInferred
		sourceColumn: [Date]
		annotation SQLBI_AttributeTypes = Date

	column 'Date With Current'
		isHidden
		lineageTag: b2292e1a-d1ae-4162-9913-4a804452134c
		dataCategory: Date
		summarizeBy: none
		isNameInferred
		sourceColumn:[Date With Current]
		sortByColumn: Date

	column Year
		isHidden
		lineageTag: 499bff53-9186-4dd4-b5c2-0df171e0d4c9
		dataCategory: Years
		summarizeBy: none
		isNameInferred
		sourceColumn: [Year]

	column 'Year Quarter Number'
		isHidden
		lineageTag: dd5881ae-f5af-41b9-b565-e47ddd5f7f1e
		dataCategory: Quarters
		summarizeBy: none
		isNameInferred
		sourceColumn: [Year Quarter Number]

	column 'Year Quarter'
		isHidden
		lineageTag: d9805701-7ea2-4122-81ec-17d6d34c973f
		dataCategory: Quarters
		summarizeBy: none
		isNameInferred
		sourceColumn: [Year Quarter]
		sortByColumn: 'Year Quarter Number'

	column 'Year Quarter With Current'
		isHidden
		lineageTag: e2112a78-221f-4d1b-8869-d7452c1aab51
		dataCategory: Months
		summarizeBy: none
		isNameInferred
		sourceColumn: [Year Quarter With Current]
		sortByColumn: 'Year Month Number'

	column Quarter
		isHidden
		lineageTag: 3a9ab12b-1c4e-4dba-90f4-734fe2fabea7
		dataCategory: QuarterOfYear
		summarizeBy: none
		isNameInferred
		sourceColumn: [Quarter]

	column 'Year Month'
		isHidden
		formatString: yyyy年m月
		lineageTag: 04dad1e2-0eb1-4f56-a5f2-231e64b02ad1
		dataCategory: Months
		summarizeBy: none
		isNameInferred
		sourceColumn: [Year Month]
		sortByColumn: 'Year Month Number'

	column 'Year Month With Current'
		isHidden
		lineageTag: 686ff0fb-4904-4bc2-a8f8-452e5c69408c
		dataCategory: Months
		summarizeBy: none
		isNameInferred
		sourceColumn: [Year Month With Current]
		sortByColumn: 'Year Month Number'

	column 'Year Month Number'
		isHidden
		lineageTag: 9d48f329-c262-40a1-9a29-84d567fefe6b
		dataCategory: Months
		summarizeBy: none
		isNameInferred
		sourceColumn: [Year Month Number]

	column Month
		isHidden
		lineageTag: 78bd8625-4aa4-4090-ab9a-f7c6b955ac6a
		dataCategory: MonthOfYear
		summarizeBy: none
		isNameInferred
		sourceColumn: [Month]
		sortByColumn: 'Month Number'

	column 'Month Number'
		isHidden
		lineageTag: 3aa4e2c1-e81a-4a3a-a823-c146eedbaebd
		dataCategory: MonthOfYear
		summarizeBy: none
		isNameInferred
		sourceColumn:[Month Number]

	column 'Day of Week Number'
		isHidden
		lineageTag: 7b7c83e5-6686-4bee-9805-3acf29f6932e
		dataCategory: DayOfWeek
		summarizeBy: none
		isNameInferred
		sourceColumn: [Day of Week Number]
		annotation SQLBI_AttributeTypes = DayOfWeek
		annotation SQLBI_FilterSafe = True

	column 'Day of Week'
		isHidden
		lineageTag: a475833c-8718-4d12-bf2c-62193dea89f7
		dataCategory: DayOfWeek
		summarizeBy: none
		isNameInferred
		sourceColumn: [Day of Week]
		sortByColumn: 'Day of Week Number'
		annotation SQLBI_FilterSafe = True

	column DateWithTransactions
		isHidden
		lineageTag: 609c73ad-e6fe-4ff7-b383-faef2fae16a4
		summarizeBy: none
		isNameInferred
		sourceColumn: [DateWithTransactions]
		annotation SQLBI_AttributeTypes = DateDuration

	column IsHisDate
		isHidden
		lineageTag: 65caf311-e4c6-489c-aabb-5dbb49565f56
		summarizeBy: none
		isNameInferred
		sourceColumn: [IsHisDate]

	hierarchy Calendar
		isHidden
		lineageTag: cf2e9f77-2636-489b-9b20-be76dc7aed17
		level Year
			lineageTag: aac9e0e4-cd99-4822-b8c2-3a650f3bb0b5
			column: Year
		level Month
			lineageTag: 6fd37cd1-aa06-4902-9dcb-434a79cd293e
			column: 'Year Month'
		level Date
			lineageTag: 8dcd2770-c0c7-4477-b4b6-de1ed73b10c9
			column: Date

	partition DateAutoTemplate = calculated
		mode: import
		source = ```
				
				--  
				--     Configuration
				--  
				VAR __now = UTCNOW() + 8/24
				VAR __today = date(YEAR(__now),month(__now),day(__now))
				VAR __FirstDayOfWeek = 1
				----------------------------------------
				VAR __WeekDayCalculationType = IF ( __FirstDayOfWeek = 0, 7, __FirstDayOfWeek ) + 10
				VAR __Calendar = 
				    VAR __FirstYear = {s_year}
				    VAR __LastYear =  {e_year_expr}
				    RETURN CALENDAR (
				        DATE ( __FirstYear, 1, 1 ),
				        DATE ( __LastYear, 12, 31 )
				    )
				VAR __Step3 = 
				    GENERATE (
				        __Calendar,
				        VAR __IsStandardLocale = IF ( FORMAT( DATE( 2000, 1, 1 ), "oooo", "zh" ) = "oooo", TRUE, FALSE )
				        VAR __MonthFormatString = IF( __IsStandardLocale, "mmm", "ooo" )
				        VAR __DayFormatString = IF( __IsStandardLocale, "ddd", "aaa" )
				        VAR __LastTransactionDate = __today
				        VAR __Date = [Date]
				        VAR __YearNumber = YEAR ( __Date )
				        VAR __QuarterNumber = QUARTER ( __Date )
				        VAR __YearQuarterNumber = CONVERT ( __YearNumber * 4 + __QuarterNumber - 1, INTEGER )
				        VAR __MonthNumber = MONTH ( __Date )
				        VAR __WeekDayNumber = WEEKDAY ( __Date, __WeekDayCalculationType )
				        VAR __WeekDay = FORMAT ( __Date, __DayFormatString, "zh" )
				        RETURN ROW ( 
				            "Date With Current", SWITCH(TRUE(),__Date == __today,"今日",__Date == __today-1,"昨日",FORMAT(__Date,"yyyy年m月d日")),
				            "Year", __YearNumber,
				            "Year Quarter Number", __YearQuarterNumber,
				            "Year Quarter", FORMAT ( __YearNumber, "0000", "zh" ) & "-" &  FORMAT ( __QuarterNumber, "\\Q0", "zh" ),
				            "Year Quarter With Current", IF(and(year(__Date)==year(__today),Quarter(__Date)==Quarter(__today)),"当前季度", FORMAT ( __YearNumber, "0000", "zh" ) & "-" &  FORMAT ( __QuarterNumber, "\\Q0", "zh" )),
				            "Quarter", FORMAT( __QuarterNumber, "\\Q0", "zh" ),
				            "Year Month", date( __YearNumber, __MonthNumber ,1),
				            "Year Month With Current", IF(and(year(__Date)==year(__today),month(__Date)==month(__today)),"当前月", FORMAT ( __Date, "yyyy年m月")),
				            "Year Month Number", __YearNumber * 12 + __MonthNumber - 1,
				            "Month", FORMAT ( __Date, __MonthFormatString, "zh" ),
				            "Month Number", __MonthNumber,
				            "Day of Week Number", __WeekDayNumber,
				            "Day of Week", __WeekDay,
				            "IsHisDate", __Date < __today 
				        )
				    )
				RETURN
				    __Step3
				```

        annotation SQLBI_Template = Dates
        annotation SQLBI_TemplateTable = DateAutoTemplate
        annotation SQLBI_CalendarType = Calendar
"#;
