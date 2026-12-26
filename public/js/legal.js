import { showDialog } from "./dialog.js";

export const CONTACT_EMAIL = "dcheapadmin@gmail.com";
const UPDATED = "Last updated: 26 December 2026";

const ABOUT = `Cyber Attendance is a web-based system for taking class attendance.

Each lecturer has a private workspace to set the lecture location and radius, open a timed session for a course, share a link or QR code with the class, and export the records.

Attendance records are permanently deleted 14 days after submission, so lecturers should export them as soon as possible.

Students submit from their own phones while the session is open. The system checks the time window, the distance from the lecture location and repeat submissions.

Location checks reduce misuse but cannot prove that a person is physically present. Lecturers should confirm important records, for example with a head count.`;

const TERMS = `${UPDATED}

1. Using the service
Cyber Attendance is provided for recording attendance at genuine classes. By using it you agree to these terms.

2. Lecturer accounts
Register with your own email address, keep your password private and tell us promptly if you suspect misuse. You are responsible for activity in your workspace, for sharing your link only with your class, and for the records you export.

3. Student submissions
Submit only your own true details, from your own device, while you are at the lecture. Submitting for another person, faking your location or using automated tools is not allowed and may lead to action under your institution's rules.

4. Acceptable use
Do not attempt to access another person's workspace or records, disrupt the service or get around its security checks.

5. Records, retention and accuracy
Attendance records are automatically and permanently deleted 14 days after submission. Lecturers are responsible for exporting them before then; deleted records cannot be recovered. Attendance records support, but do not replace, a lecturer's own judgement and institutional procedures.

6. Availability
The service is provided as available, without a guarantee that it will be uninterrupted or error free. Keep your own copies of important records.

7. Changes
We may update these terms. Continued use after an update means you accept it.

Questions: ${CONTACT_EMAIL}`;

const PRIVACY = `${UPDATED}

What we collect
Lecturers: email address, sign-in details, saved lecture location, session settings and a log of actions such as starting or deleting.
Students: full name, matric number, department, faculty, course, submission time, location at the moment of submission, and a random identifier stored in the browser.

Why we collect it
To record attendance, confirm that submissions are made near the lecture location, prevent duplicate or proxy submissions and protect the service. Location is not tracked continuously.

Who can see it
The lecturer who ran the session sees that session's records, including location. The system administrator can access stored data to run and support the service. We do not sell personal data.

Service providers
Data is processed using Google Firebase and reCAPTCHA, which may process it outside Nigeria. The website is hosted by Netlify, and some page components load from public content delivery networks.

How long it is kept
Attendance records, including submission locations, are deleted automatically 14 days after submission (the clean-up runs daily), or earlier if the lecturer deletes them. The related duplicate and request history is removed on the same schedule. To prevent proxy submissions, each lecturer's workspace keeps its own student profile (name, matric number, department, faculty) and device link for longer, until that lecturer resets them. Action logs are also kept. Exported files are kept by whoever downloads them.

Your rights
Under the Nigeria Data Protection Act 2023 you may ask to see, correct or delete your personal data, object to or restrict its use (your lecturer can also reset your saved details), or complain to the Nigeria Data Protection Commission.

Requests: ${CONTACT_EMAIL}`;

const show = (title, message) => showDialog({ title, message, tone: "document", confirmText: "Close" });

async function contact() {
  const send = await showDialog({
    title: "Contact Us",
    message: `For help, feedback or a request about your data, email us at:\n\n${CONTACT_EMAIL}`,
    confirmText: "Send Email",
    cancelText: "Close"
  });
  if (send) window.location.href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("Cyber Attendance enquiry")}`;
}

export function initLegalLinks() {
  const pages = { aboutLink: () => show("About", ABOUT), termsLink: () => show("Terms of Use", TERMS), privacyLink: () => show("Privacy Policy", PRIVACY), contactLink: contact };
  for (const [id, open] of Object.entries(pages)) document.getElementById(id).addEventListener("click", open);
}
