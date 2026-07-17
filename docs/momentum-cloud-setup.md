# 动量交易云端扫描

该任务在GitHub Actions云端运行，不依赖个人电脑开机。每个美股交易日按美东时间执行：

- 10:10 ET：开盘后40分钟初扫。
- 10:16 ET：条件复核，覆盖10:00重大数据发布后的15分钟等待规则。
- 休市日：通过Alpaca市场时钟自动跳过。

结果会同步到Google文档《动量交易体系》的“自动扫描报告”标签页，同时保存到GitHub Actions运行摘要和90天报告附件。

## 必需的GitHub Secrets

在仓库 Settings → Secrets and variables → Actions 中添加：

1. `ALPACA_API_KEY_ID`
2. `ALPACA_API_SECRET_KEY`
3. `GOOGLE_SERVICE_ACCOUNT_JSON_BASE64`

可选仓库变量：

- `ALPACA_FEED=iex`：免费IEX单交易所数据，只允许输出观察结论。
- `ALPACA_FEED=sip`：全美交易所SIP数据；需要Alpaca相应实时行情权限。

## Google文档授权

1. 在Google Cloud项目启用Google Docs API。
2. 创建服务账号并下载JSON密钥。
3. 将JSON文件完整内容做Base64编码，保存为`GOOGLE_SERVICE_ACCOUNT_JSON_BASE64`，不要提交到Git。
4. 把《动量交易体系》Google文档共享给服务账号JSON中的`client_email`，权限设为“编辑者”。

文档ID和标签页名称已固定在工作流中：

- 文档ID：`1G9Y8nuAzHL-e_L0VKuxhHs7r37j6AEDN95y80QGzf1w`
- 策略标签页：`Tab 1`
- 报告标签页：`自动扫描报告`

## 风控约束

- 扫描器每次先从Google文档读取策略文字并解析当前版本。
- 当前扫描器只支持策略2.3；如果文档版本发生变化，自动停止给出介入结论，避免旧逻辑继续运行。
- 任何必选军规缺失、数据源不完整、宏观日历失败或负面风险无法排除时，都不能输出“确认可介入”。
- 任务只生成报告，不连接券商下单接口。
