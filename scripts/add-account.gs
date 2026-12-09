/**
 * Google Apps Script web app behind add-account.html (sheet "MobRise - Testeurs").
 * To install: Extensions > Apps Script in the sheet, replace the code with this file,
 * then Deploy > Manage deployments > edit (pencil) > Version: "New version" > Deploy
 * (keeps the same /exec URL used by add-account.html).
 *
 * One row per visitor:
 *   - action=visit  (page opened)  -> adds a row with the date, language, visitor id and IP, empty email
 *                                     (only once per visitor id)
 *   - action=signup (form sent)    -> fills the email in the visitor's row (or adds a row)
 * Rows with an empty email = people who opened the page without signing up.
 */

const HEADERS = ["Date", "Email", "Langue", "Visiteur", "IP", "Inscription"];

function doPost(e) {
	const p = (e && e.parameter) || {};
	if (p.website) return json({ ok: true }); // honeypot: silently ignore bots

	const lock = LockService.getScriptLock();
	lock.waitLock(10000);
	try {
		const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
		const col = columns(sheet);
		const data = sheet.getDataRange().getValues();
		const vid = String(p.vid || "").slice(0, 64);
		const lang = String(p.lang || "").slice(0, 10);
		const ip = String(p.ip || "").slice(0, 45);
		const now = new Date();

		const findRow = (c, value) => {
			if (!value) return -1;
			for (let i = 1; i < data.length; i++) {
				if (String(data[i][c - 1]).trim().toLowerCase() === value.toLowerCase()) return i + 1;
			}
			return -1;
		};
		const newRow = () => {
			const row = sheet.getLastRow() + 1;
			sheet.getRange(row, col.Date).setValue(now);
			sheet.getRange(row, col.Langue).setValue(lang);
			if (vid) sheet.getRange(row, col.Visiteur).setValue(vid);
			if (ip) sheet.getRange(row, col.IP).setValue(ip);
			return row;
		};

		if (p.action === "visit") {
			if (findRow(col.Visiteur, vid) === -1) newRow();
			return json({ ok: true });
		}

		// signup (also the default, for pages still cached without "action")
		const email = String(p.email || "").trim();
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return json({ ok: false, error: "invalid" });
		if (findRow(col.Email, email) !== -1) return json({ ok: true, duplicate: true });

		let row = findRow(col.Visiteur, vid);
		if (row !== -1 && String(data[row - 1][col.Email - 1]).trim() !== "") row = -1; // this browser already signed up another email
		if (row === -1) row = newRow();
		sheet.getRange(row, col.Email).setValue(email);
		sheet.getRange(row, col.Inscription).setValue(now);
		if (ip) sheet.getRange(row, col.IP).setValue(ip);
		return json({ ok: true });
	} catch (err) {
		return json({ ok: false, error: "server" });
	} finally {
		lock.releaseLock();
	}
}

/** Column index (1-based) of each header; missing headers are added at the end of row 1. */
function columns(sheet) {
	const lastCol = Math.max(sheet.getLastColumn(), 1);
	const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim());
	const col = {};
	HEADERS.forEach(name => {
		let i = header.findIndex(h => h.toLowerCase() === name.toLowerCase());
		if (i === -1) {
			i = header.length;
			if (header.length === 1 && header[0] === "") i = 0;
			header[i] = name;
			sheet.getRange(1, i + 1).setValue(name);
		}
		col[name] = i + 1;
	});
	return col;
}

function json(obj) {
	return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
