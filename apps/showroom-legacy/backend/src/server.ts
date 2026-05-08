import "dotenv/config";
import app from "./app.js";
import { startBackupWorker } from "./backup.js";
import { startReminderWorker } from "./reminders.js";

const host = process.env.HOST ?? "0.0.0.0";
const port = Number(process.env.PORT ?? 4300);

app.listen(port, host, () => {
  console.log(`API running on http://${host}:${port}`);
  startReminderWorker();
  startBackupWorker();
});
