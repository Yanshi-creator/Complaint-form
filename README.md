# Rama Electronics complaint system

- `index.html`: customer complaint form (sends to the Google Apps Script).
- `admin.html`: technician and admin app (same logins as before).
  - Admin: workload per technician, assign or change technician with one tap, "Auto-assign now", mark someone away today.
  - Admin "Team" button: add technicians, change user IDs' passwords, switch a login off, edit the quick-note buttons, change the admin password (needs ASSIGN_URL).
  - Technicians: jobs grouped by area, "Plan today's route" in Google Maps, "On my way" WhatsApp to the customer, the customer's past complaints, quick-note buttons for what was wrong and what they did (plus their own most-used notes), and notes no longer disappear when the list refreshes.
- `auto-assign.gs`: its own Google Apps Script project. Auto-assigns new complaints every minute (same customer, pincode, area, brand, workload, who's away) and powers the admin app's assign buttons. Setup steps are at the top of the file. Paste its Web app URL into `admin.html` as `ASSIGN_URL`.
