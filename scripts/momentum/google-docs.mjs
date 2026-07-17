import crypto from "node:crypto";

const DOCS_SCOPE = "https://www.googleapis.com/auth/documents";

function base64Url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function loadServiceAccount() {
  const encoded = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64;
  if (!encoded) {
    throw new Error("缺少 GOOGLE_SERVICE_ACCOUNT_JSON_BASE64");
  }

  const raw = Buffer.from(encoded, "base64").toString("utf8");
  const account = JSON.parse(raw);
  if (!account.client_email || !account.private_key || !account.token_uri) {
    throw new Error("Google服务账号JSON缺少 client_email/private_key/token_uri");
  }
  return account;
}

async function getAccessToken() {
  const account = loadServiceAccount();
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64Url(JSON.stringify({
    iss: account.client_email,
    scope: DOCS_SCOPE,
    aud: account.token_uri,
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claim}`;
  const signature = crypto.sign("RSA-SHA256", Buffer.from(unsigned), account.private_key);
  const assertion = `${unsigned}.${base64Url(signature)}`;

  const response = await fetch(account.token_uri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) {
    throw new Error(`Google OAuth失败：${response.status} ${await response.text()}`);
  }
  return (await response.json()).access_token;
}

async function docsRequest(url, options = {}) {
  const token = await getAccessToken();
  const response = await fetch(url, {
    ...options,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(options.headers || {}),
    },
  });
  if (!response.ok) {
    throw new Error(`Google Docs API失败：${response.status} ${await response.text()}`);
  }
  return response.json();
}

function flattenTabs(tabs, output = []) {
  for (const tab of tabs || []) {
    output.push(tab);
    flattenTabs(tab.childTabs, output);
  }
  return output;
}

function textFromStructuralElements(elements = []) {
  let output = "";
  for (const item of elements) {
    if (item.paragraph) {
      for (const element of item.paragraph.elements || []) {
        output += element.textRun?.content || "";
      }
    } else if (item.table) {
      for (const row of item.table.tableRows || []) {
        for (const cell of row.tableCells || []) {
          output += textFromStructuralElements(cell.content);
        }
      }
    } else if (item.tableOfContents) {
      output += textFromStructuralElements(item.tableOfContents.content);
    }
  }
  return output;
}

export async function readStrategyDocument(documentId, mainTabTitle = "Tab 1") {
  const document = await docsRequest(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}?includeTabsContent=true`,
  );
  const tabs = flattenTabs(document.tabs);
  const mainTab = tabs.find((tab) => tab.tabProperties?.title === mainTabTitle) || tabs[0];
  if (!mainTab) throw new Error("Google文档没有可读取的标签页");

  return {
    revisionId: document.revisionId,
    tabId: mainTab.tabProperties.tabId,
    tabTitle: mainTab.tabProperties.title,
    text: textFromStructuralElements(mainTab.documentTab?.body?.content),
    tabs,
  };
}

export async function appendReportToDocument({
  documentId,
  reportTabTitle = "自动扫描报告",
  report,
}) {
  const document = await docsRequest(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}?includeTabsContent=true`,
  );
  const tabs = flattenTabs(document.tabs);
  const reportTab = tabs.find((tab) => tab.tabProperties?.title === reportTabTitle);
  if (!reportTab) throw new Error(`未找到Google文档标签页：${reportTabTitle}`);

  const content = reportTab.documentTab?.body?.content || [];
  const endIndex = content.at(-1)?.endIndex;
  if (!endIndex || endIndex < 1) throw new Error("无法确定报告标签页写入位置");

  return docsRequest(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}:batchUpdate`,
    {
      method: "POST",
      body: JSON.stringify({
        requests: [{
          insertText: {
            location: {
              index: Math.max(1, endIndex - 1),
              tabId: reportTab.tabProperties.tabId,
            },
            text: `\n${report.trim()}\n`,
          },
        }],
        writeControl: { requiredRevisionId: document.revisionId },
      }),
    },
  );
}

export function serviceAccountEmail() {
  return loadServiceAccount().client_email;
}
