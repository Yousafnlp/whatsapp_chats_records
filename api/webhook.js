import { google } from "googleapis";
import fs from "fs";

const SPREADSHEET_ID = process.env.GSHEET_SPREADSHEET_ID;
const SHEET_RANGE = process.env.GSHEET_RANGE || "Sheet1!A:D";

let SERVICE_ACCOUNT = null;

// Load service account: either from env or file
if (process.env.GSHEET_SERVICE_ACCOUNT) {
  try {
    if (process.env.GSHEET_SERVICE_ACCOUNT.trim().endsWith(".json")) {
      SERVICE_ACCOUNT = JSON.parse(
        fs.readFileSync(process.env.GSHEET_SERVICE_ACCOUNT.trim(), "utf8")
      );
    } else {
      SERVICE_ACCOUNT = JSON.parse(process.env.GSHEET_SERVICE_ACCOUNT);
    }
    if (SERVICE_ACCOUNT.private_key) {
      SERVICE_ACCOUNT.private_key = SERVICE_ACCOUNT.private_key.replace(
        /\\n/g,
        "\n"
      );
    }
  } catch (e) {
    console.error("Invalid GSHEET_SERVICE_ACCOUNT value:", e);
  }
} else if (fs.existsSync("./service-account.json")) {
  SERVICE_ACCOUNT = JSON.parse(
    fs.readFileSync("./service-account.json", "utf8")
  );
}

const MY_NUMBER = "923274093454"; // your WhatsApp number

async function logToGoogleSheets({ name, from, messageText }) {
  if (!SERVICE_ACCOUNT || !SPREADSHEET_ID)
    throw new Error("Missing Sheets config");

  const jwtClient = new google.auth.JWT({
    email: SERVICE_ACCOUNT.client_email,
    key: SERVICE_ACCOUNT.private_key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });

  await jwtClient.authorize();
  const sheets = google.sheets({ version: "v4", auth: jwtClient });

  const existing = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: SHEET_RANGE,
  });

  const rows = existing.data.values || [];
  const numberIndex = rows.findIndex((r) => r[1] === from);

  if (numberIndex !== -1) {
    const existingMsg = rows[numberIndex][2] || "";
    const updatedMsg = existingMsg
      ? `${existingMsg}, ${messageText}`
      : messageText;
    if (!updatedMsg.trim() || !/^[,]+$/.test(messageText.trim())) {
      return res.json({ ok: true });
    }
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `Sheet1!C${numberIndex + 1}:D${numberIndex + 1}`,
      valueInputOption: "RAW",
      requestBody: { values: [[updatedMsg]] },
    });
  } else {
    const row = [name || "", from, messageText || ""];
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: SHEET_RANGE,
      valueInputOption: "RAW",
      requestBody: { values: [row] },
    });
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    console.log("Incoming request body:", JSON.stringify(req.body, null, 2));

    const payload = req.body.entry?.[0]?.changes?.[0]?.value || {};
    const contact = payload.contacts?.[0] || {};
    const message = payload.messages?.[0] || {};

    const name = contact.profile?.name || "";
    const from = message.from || contact.wa_id || "";
    const messageText = message.text?.body || "";

    // ✅ Skip if empty or only commas
    if (!messageText.trim() || !/^[,]+$/.test(messageText.trim())) {
      return res.json({ ok: true });
    }
    await logToGoogleSheets({ name, from, messageText });
    return res.json({ ok: true });
  } catch (err) {
    console.error("Webhook error:", err);
    return res.status(500).json({ error: err.message || "internal error" });
  }
}
