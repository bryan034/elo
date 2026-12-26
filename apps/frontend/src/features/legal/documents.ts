import type { LegalVersions } from '@/lib/api/legal';

export type LegalDocumentId = 'terms' | 'privacy';
export type LegalBlock = string | { list: string[]; ordered?: boolean } | { table: { head: string[]; rows: string[][] } };
export type LegalDocumentText = { title: string; intro: LegalBlock[]; sections: { heading: string; blocks: LegalBlock[] }[] };

/** Versions of the text below. Must match services/profile-service/app/domain/legal.py. */
export const LEGAL_VERSIONS: LegalVersions = { terms_version: '2026-12-25-free-release', privacy_version: '2026-12-25-free-release' };
export const LEGAL_UPDATED = '25 December 2026';
export const LEGAL_CONTACT = 'elosupportsg@gmail.com';

export const legalDocuments: Record<LegalDocumentId, LegalDocumentText> = {
  terms: {
    title: 'Terms of Service',
    intro: [
      'These terms are a contract between you and elo’s Support Team ("elo", "we", "us"). Please read these terms before you tick the box to agree. We ask you to do this when you register or first sign in and when the terms change. If you accepted our beta terms, this version replaces them when you accept it. Our Privacy Policy explains how we handle your personal data.',
    ],
    sections: [
      { heading: '1. elo is free', blocks: [
        { list: [
          'elo is open to the public and free to use. **We collect no money.** We do not charge fees, take payments or ask for card details.',
          'elo has a Free plan and a Premium plan. Premium and extra roadmap weeks cannot be bought. We may offer paid features later.',
          '**Free Premium:** we may give an account Premium at no charge, for example after a request through our Premium form, or because of the email address or organisation it is registered with. We decide who receives it. It needs no card, never turns into a paid plan by itself and never leads to a charge. It may have an end date, and we may end it. Your account then returns to the Free plan and your saved work stays.',
          'If a welcome message in elo said we would tell you before your free Premium ends, or before any payment is required, we will.',
          '**You will never be charged unless you agree to paid terms first.** Before we introduce paid features, we will publish new terms and a new privacy policy, with at least 5 days\' notice. You will need to open and accept both to keep using elo. You do not have to accept them.',
          'If a company takes over elo, these terms will pass to it, and we will tell you at least 5 days before.',
        ] },
      ] },
      { heading: '2. Who can use elo', blocks: [
        { list: [
          'You must be at least 13.',
          'If you are under 18, you confirm that a parent or guardian agrees to these terms and the Privacy Policy, and use elo with their agreement.',
          'Users under 18 cannot book expert chats.',
          'Keep one account per person, give accurate details, including your age, and keep your password safe.',
          'You are responsible for activity on your account. Tell us at elosupportsg@gmail.com if you think someone else has used it.',
        ] },
      ] },
      { heading: '3. What elo provides', blocks: [
        'elo helps you prepare for a career goal. It includes Skills Profile, Career Goal, Evaluation, Roadmap, Jobs, Network and the Pip helper.',
        'elo is still being developed. Features may be incomplete, change often, stop working or be removed without notice, and elo may be unavailable at times. Data may be lost; keep your own copies of your CV and anything else important. We may end elo at any time.',
        'While your analytics choice is on, elo measures how the signed-in workspace is used, on its own server in Singapore and without cookies, as section 4 of the Privacy Policy explains. You can switch this off in Settings.',
        'Free accounts have the limits shown in elo, such as one CV upload, one new career goal, one roadmap week and three quizzes each month. Some Network features, such as finding and messaging experts, need Premium. We may change these limits.',
      ] },
      { heading: '4. AI-generated content', blocks: [
        { list: [
          'elo uses AI to produce evaluations, research, roadmaps, quizzes, grades and replies. They can be inaccurate, incomplete, out of date or unsuitable for you.',
          'elo gives general guidance, not professional career, legal, financial, educational or immigration advice.',
          'elo does not promise interviews, job offers, admission, employment or any salary.',
          'You decide what to do with elo\'s suggestions, and you are responsible for those decisions. Check important facts, such as job requirements, with the employer.',
          'Pip changes your plan or saved jobs only when you ask it to. Review the changes it reports.',
        ] },
      ] },
      { heading: '5. Jobs', blocks: [
        { list: [
          'Listings come from employers\' public job boards. They may be out of date or withdrawn, and elo does not verify them.',
          'elo does not submit applications or send your CV or profile to employers. You apply on the employer\'s own site, under its terms.',
          'Application statuses in elo are what you record. They are not confirmed with employers.',
          'Links to other job sites, such as LinkedIn or Indeed, take you to services elo does not control.',
        ] },
      ] },
      { heading: '6. Network', blocks: [
        { list: [
          '**Age:** you must be 18 or older to publish a Network profile, host or book a coffee chat.',
          '**Experts are independent.** They are not elo\'s employees or agents, and their advice is their own. We review expert applications and verify email addresses and LinkedIn profiles, but we do not guarantee any expert\'s identity, knowledge, conduct or advice.',
          '**Chats are between you and the expert.** elo is not a party to them and is not responsible for what is said or done in them, or for any meeting that follows.',
          'You can create a Network profile with a photo, headline and work experience. Check any entries imported from your CV before sharing. Keep your information accurate and only upload a photo you have the right to use.',
          'If you turn on discovery, you let us display your profile to eligible members and suggest it to people whose career goal matches your experience. You can turn discovery off at any time. Existing connections and messages remain.',
          'You can apply to host coffee chats. We review applications before listing experts.',
          '**Conduct:** be respectful. Do not harass anyone, sell to or recruit from other users without their agreement, record a chat without everyone\'s consent, or ask for or make payments of any kind.',
          '**Experts must** keep their profile accurate, keep chats they accept, and not share confidential information belonging to their employer or anyone else.',
          '**Meetings** take place on the service the expert links to, under that service\'s terms.',
          '**Reports:** report a problem in elo. We may suspend or remove anyone who breaks these rules.',
        ] },
      ] },
      { heading: '7. Your content', blocks: [
        { list: [
          'You own the CVs, messages, notes and other content you add to elo.',
          'You let us host, copy, process and display your content only to provide elo to you, keep elo safe, and meet legal duties. This permission ends when you delete the content, except for backups kept for a limited time and messages you already sent to others.',
          'When you upload a CV, we keep the original file privately until you delete that CV or your account. We process it to provide career planning and suggest work experience for your Network profile. Other members cannot access your original file.',
          'Experts let us display their public profile in elo while it is listed.',
          'Only upload content you have the right to use. Do not upload another person\'s CV or personal data without their permission.',
          'You may use the roadmaps, evaluations and other results elo produces for you for your own career purposes.',
          'If you send us feedback, we may use it without owing you anything.',
        ] },
      ] },
      { heading: '8. Acceptable use', blocks: [
        'Do not:',
        { list: [
          'give false information, impersonate someone, or misstate your age or qualifications;',
          'try to get around usage limits, extract elo\'s AI instructions, or use elo\'s AI for tasks unrelated to your career;',
          'scrape, copy or resell elo, or reverse engineer it except where the law allows;',
          'overload elo, probe its security, or try to reach other users\' data;',
          'send spam or harmful material, or use elo for anything unlawful;',
          'share or sell your account.',
        ] },
      ] },
      { heading: '9. Suspension and closure', blocks: [
        'You can stop using elo at any time, and delete your account in Settings whenever you like, as the Privacy Policy explains. We may suspend or close any account, including one that breaks these terms or puts others at risk. We will give notice where it is reasonable to do so.',
      ] },
      { heading: '10. elo\'s property', blocks: [
        'elo\'s software, design, text and brand belong to us or our licensors. We give you a personal, non-transferable right to use elo under these terms.',
      ] },
      { heading: '11. Other services', blocks: [
        'elo works with services we do not control, including Google, LinkedIn, Apple, AI providers, employers\' job sites and meeting services. Their own terms apply to your use of them, and we are not responsible for them.',
      ] },
      { heading: '12. No warranties', blocks: [
        'elo is provided free of charge, "as is" and "as available", with all faults. To the fullest extent the law allows, we make no promises of any kind about elo, including that it will be available, uninterrupted, secure, error-free, accurate, or fit for any purpose, or that your data will not be lost. Nothing in these terms removes rights you have under Singapore consumer protection law that cannot be removed.',
      ] },
      { heading: '13. No liability', blocks: [
        { list: [
          'elo is free, and you use it at your own risk.',
          'To the fullest extent the law allows, we are not liable to you for any loss or damage of any kind arising from elo or these terms, however it arises, including from negligence. This includes loss of job opportunities, admission, income, profit, data or time, and loss caused by AI output, experts, other users, job listings, other services, or events outside our reasonable control.',
          'If a court decides that any of this cannot be excluded, our total liability to you for all claims is limited to S$50.',
          'Any claim must be brought within one year of the event that caused it.',
          'Nothing in these terms excludes or limits liability for death or personal injury caused by negligence, for fraud, or for anything else the law does not allow us to exclude or limit.',
        ] },
      ] },
      { heading: '14. Your responsibility to us', blocks: [
        'You agree to cover our reasonable losses and costs, including legal costs, from claims by others that arise from your content, your breach of these terms, your misuse of elo, or your dealings with experts or other users.',
      ] },
      { heading: '15. Changes to these terms', blocks: [
        'We will give at least 5 days\' notice of material changes by email or in elo. You will need to open and accept the new version to keep using elo, and it applies to you only once you accept it. If you do not agree, you can sign out or delete your account on the acceptance screen.',
      ] },
      { heading: '16. Disputes and governing law', blocks: [
        'Singapore law governs these terms. Please contact us first, and we will try to resolve the issue within 30 days. If we cannot, the courts of Singapore have jurisdiction, including the Small Claims Tribunals where they apply.',
      ] },
      { heading: '17. General', blocks: [
        { list: [
          'These terms and the Privacy Policy are the whole agreement between you and elo.',
          'If part of these terms cannot be enforced, the rest still applies.',
          'If we do not enforce a term straight away, we can still enforce it later.',
          'We may transfer these terms to a company that takes over elo, after 5 days\' notice. You may not transfer them.',
          'No one else has rights under these terms under the Contracts (Rights of Third Parties) Act 2001.',
        ] },
      ] },
      { heading: '18. Contact', blocks: [
        'elo’s Support Team. Email: elosupportsg@gmail.com.',
      ] },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    intro: [
      'This policy explains what personal data elo collects, why, who receives it, how long we keep it and the choices you have. In short: we use your information to run elo for you, we do not sell it, we collect no money from you, and your data is not used to train AI models.',
    ],
    sections: [
      { heading: '1. Who we are', blocks: [
        'elo is open to the public and free to use. It is provided by its Support Team ("elo", "we", "us"). We are responsible for your personal data under Singapore\'s Personal Data Protection Act 2012 (PDPA).',
        'Our Data Protection Officer is Bryan. Contact: elosupportsg@gmail.com.',
        'If you accepted our beta privacy policy, this policy replaces it once you accept this one. If a company takes over elo, we will tell you at least 5 days before it does.',
      ] },
      { heading: '2. No payments, and free Premium', blocks: [
        'elo collects no money. We do not ask for, collect or store card or bank details. Premium and extra roadmap weeks cannot be bought. If we add paid features, it will be under new documents you will need to accept first.',
        '**Free Premium.** We may give an account Premium at no charge. We record that you have it, how it was given and its end date, if there is one. We may also add an email address, or an organisation\'s email domain, so that a verified account using it gets Premium. We may add an email address before its owner has an elo account. We use an address added this way only to give and manage free Premium.',
      ] },
      { heading: '3. Information we collect', blocks: [
        'We collect what you give us, what elo creates as you use it, and technical and usage information. Each feature collects only what it needs.',
        { table: {
          head: ['Information', 'Examples', 'When'],
          rows: [
            ['Account', 'Name, email address, password (stored only in hashed form), your confirmation that you are 13 or older, the versions of these documents you accepted and when, your marketing choice, your plan and any free Premium, and the provider identifier, verified email and suggested display name if you use Google or LinkedIn sign-in', 'When you register or sign in'],
            ['Background and planning', 'Whether you study or work; school, course, year and graduation year; employer, role and industry; target application date; weekly study hours; periods when you have less time', 'During setup and when you edit your profile'],
            ['CVs and skills', 'CV files you upload; the work history, education, projects, skills and dates we extract from them; your answers in CV review chats; skills, experience and interests you add yourself; your self-ratings', 'When you use Skills Profile'],
            ['Career goal and research', 'Your target role, employer and field; job descriptions you paste, upload or link; your goal and discovery chats; the research and evaluations we produce for your goal', 'When you use Career Goal and Evaluation'],
            ['Roadmap and progress', 'Study settings, interview date, plans, tasks, notes, progress, weekly feedback, quiz answers and their grades, and your free monthly roadmap weeks', 'When you use Roadmap'],
            ['Calendar (optional)', 'Your list of calendars, busy times on the calendars you choose, and study sessions you choose to add as events', 'Only if you connect Google Calendar or add an iCloud calendar link'],
            ['Jobs', 'Jobs you save, links you paste, and the application statuses you record', 'When you use Jobs'],
            ['Network (18 and over)', 'Your optional profile photo, headline, work history, visibility choice and saved profiles. Members: connection and booking requests, your question, messages, private prep and notes, and any reports. Experts: your application, verified email, LinkedIn profile, public bio, experience, skills, availability and meeting links', 'When you use Network'],
            ['Pip helper', 'Your messages to Pip, its replies, and the page you asked from', 'When you chat with Pip'],
            ['Usage analytics', 'Pages you view, buttons and links you click, time on each page and in elo overall, referring site, device and browser details, approximate location worked out from your IP address (the address itself is not stored), page performance and browser errors. See section 4', 'In the signed-in workspace while analytics is on. It starts off if you tell us you are in secondary school'],
            ['Interest in paid features', 'That you chose to buy extra roadmap weeks and how many, or opened the Premium form, and when', 'When you use those buttons, whether or not analytics is on'],
            ['Technical', 'Session and theme cookies, IP address, device time zone, and server logs of requests and errors', 'Whenever you use elo'],
          ],
        } },
        'We do not use advertising cookies, cross-site tracking or ad tracking.',
        '**NRIC numbers and personal details.** elo checks each CV for Singapore NRIC and FIN numbers when you upload it. If it finds one, it rejects the file without storing it, so remove the number and upload a new copy. Before any AI processing, we also mask NRIC and FIN numbers, email addresses, phone numbers, card and passport numbers, dates of birth and street addresses that we detect in what you upload or type. Detection can miss unusual formats. Please leave out anything else your CV does not need, such as your photo, date of birth, health or religion. Do not include referees\' names or contact details unless the referee has agreed.',
      ] },
      { heading: '4. Usage analytics, cookies and browser storage', blocks: [
        'elo measures how the signed-in workspace is used with Umami, an open-source analytics tool that elo runs itself on its own server in Singapore, with its own database. No analytics company receives this data, and it does not leave Singapore.',
        'Analytics runs only inside the signed-in workspace and only while your analytics choice is on. It is on by default, starts off if you tell us you are in secondary school, and you can switch it off at any time in Settings. Signed-out pages, including sign-in, sign-up and these documents, send nothing. Switching it off stops collection from then on.',
        'What analytics collects:',
        { list: [
          'pages you view (the page address only, with IDs and query strings removed) and how long each page is open and visible, and how long you are active in elo in total;',
          'which buttons and links you click (their label, with numbers and email addresses removed);',
          'the site that referred you and any campaign tags in the link;',
          'your browser, operating system, device type, screen size and language;',
          'your approximate location (country, region and city), worked out from your IP address; the IP address itself is not stored;',
          'page performance (how quickly pages load and respond);',
          'browser errors: the error message and the page it happened on, with IDs, numbers and email addresses removed;',
          'an anonymous visit identifier that Umami derives from a hash. It is not linked to your account, email or name, and we do not send your account ID to Umami.',
        ] },
        'Analytics never collects session recordings, heatmaps, keystrokes, typed text or form values, your CV, goals or chat messages. It is not used for advertising, profiling or automated decisions, and it is not sold or shared.',
        'We use analytics to understand how people use elo, find what is confusing or broken, and improve its speed and reliability. Only the Support Team can see it, through a restricted dashboard that requires a separate sign-in and an authenticator code. Anonymous Umami events are deleted automatically after 12 months. We cannot single them out for early deletion. Separately, elo keeps daily page totals and extra-week button clicks with your account ID for up to 37 days to count returning users and calculate time per user. Authorised staff can see which accounts were active and on which days. These totals are removed when you delete your account.',
        '**Interest in paid features.** When you choose to buy extra roadmap weeks or open the Premium form, elo records that with your account ID so we can understand demand. Nothing is bought. This record is separate from your analytics choice and is kept until you delete your account. If you submit the Premium form, elo matches the email you enter in Google Forms to your verified account. Authorised staff see the matching email and submission date to review access. Your answer stays in Google Forms, and deleting your elo account does not remove it. Email us if you want it removed.',
        '**Cookies and browser storage.** Umami sets no cookies. elo uses only the cookies it needs to work: a session cookie that keeps you signed in and a theme cookie that remembers light or dark mode. Authorised staff also use separate access and session cookies for the admin portal. elo also keeps some working state in your browser\'s storage, such as tour progress, study timers and unsent drafts; it stays on your device. We do not use advertising or cross-site tracking cookies.',
      ] },
      { heading: '5. How we use your information', blocks: [
        { ordered: true, list: [
          '**Run your account:** register you, verify your email with one-time codes, sign you in, keep sessions secure and reset passwords.',
          '**Apply age rules:** record your confirmation that you are 13 or older, and keep expert chats for users who confirm they are 18 or older.',
          '**Build your plan:** read your CV, compare your skills with your career goal, write your evaluation and roadmap, schedule study sessions and answer your questions.',
          '**Research your goal:** search public web sources about your target role and employer. Searches are built from your goal and the question you asked, not from your CV.',
          '**Network:** use your career goal to suggest experts and members who have shared relevant experience. We never publish your CV automatically. When you book, the expert sees your display name, your question and the booked time.',
          '**Sync your calendar, if you connect one:** plan around your busy times, and add the study sessions you choose to export.',
          '**Apply plan limits:** apply the usage limits shown in elo, review Premium requests and give free Premium.',
          '**Improve elo:** use analytics to see which pages and features are used, where people get stuck, and how fast and reliable elo is. We use it only to improve elo, never for advertising (see section 4).',
          '**Keep elo safe:** limit abuse, verify experts\' email and LinkedIn profile, review reports and investigate misuse.',
          '**Fix problems:** diagnose failures from service logs.',
          '**Contact you:** send sign-in codes and notices about your account or these documents. We send news and offers only if you opt in. You can opt out at any time in Settings or with the unsubscribe link in every such email.',
          '**Meet legal duties:** keep records the law requires and respond to lawful requests.',
        ] },
        'We do not sell your personal data. We do not use your CVs, chats or other content to train AI models, and our AI providers are not permitted to train on it.',
        '**Consent.** Please read this policy before you tick the box to consent to the uses listed above. We ask for your consent when you register or first sign in and when the policy changes. If you are under 18, you also confirm that a parent or guardian agrees. Optional features, such as calendar sync and expert chats, ask again when you turn them on. Marketing email is a separate, unticked choice and is never required.',
        'Usage analytics is covered by the consent you give when you create an account, and you can withdraw it at any time by switching analytics off in Settings. The PDPA also allows some uses without consent: we rely on its business improvement exception for analytics only as a fallback, and on its legitimate interests exception only to keep elo secure and to prevent fraud and abuse.',
        '**Withdrawing consent.** To withdraw consent for the data we need to run your account, choose Delete account in Settings or on the acceptance screen. You can also email our Data Protection Officer from the email address on your account. We will complete email requests within 20 working days. Section 9 explains what we delete and what stays. You can switch off usage analytics and marketing emails separately in Settings at any time without deleting your account.',
      ] },
      { heading: '6. How elo uses AI', blocks: [
        'elo uses AI models (large language models) to:',
        { list: [
          'extract your skills and experience from your CV, and check them against the CV text;',
          'ask you about your CV and interpret your answers;',
          'set up your career goal, answer questions about it, and research the role on the public web;',
          'compare your skills with your goal, write your roadmap, tasks and quizzes, and grade your quiz answers;',
          'run Pip, which can also make changes you ask for, such as moving a study session or updating a job application\'s status.',
        ] },
        'These requests go to external AI providers. Each request sends only the text that feature needs, such as your CV text, goal, profile details, messages or task details, with detected NRIC and FIN numbers and contact details masked. Today our AI provider is OpenAI, reached directly or through the OpenRouter routing service. Our providers may not use your data to train AI models, and OpenAI does not keep request contents after responding under its zero data retention terms. We may move to other providers, including open models run by other companies. Any new provider must meet the same no-training rule, and we will update section 7 before the change.',
        'AI output can be wrong or incomplete. Treat evaluations, roadmaps, research and grades as guidance, and check anything important. Research shows its sources so you can check them. elo does not share AI results about you with employers.',
      ] },
      { heading: '7. Who receives your information', blocks: [
        'We share personal data only with providers that help run elo, with people you choose to connect with, or when the law requires it. Our providers may use it only to provide their service to us.',
        { table: {
          head: ['Recipient', 'What they receive', 'Why', 'Where'],
          rows: [
            ['Vultr', 'Everything elo stores, including backups and usage analytics', 'Hosts our servers, databases, backups and our own Umami analytics', 'Singapore'],
            ['OpenAI', 'Text each AI feature needs, with detected NRIC and FIN numbers and contact details masked; not used for training or kept', 'AI processing and web research', 'United States'],
            ['OpenRouter', 'The same AI requests, passed on to OpenAI; not used for training', 'Routing AI requests', 'United States'],
            ['Google', 'Sign-in requests, calendar access you grant, optional Premium waitlist responses, and the email address and messages we send you through Gmail', 'Google sign-in, calendar sync, waitlist and email', 'Global, including outside Singapore'],
            ['Apple', 'Requests for the iCloud calendar link you provide', 'Calendar sync', 'Global, including outside Singapore'],
            ['LinkedIn', 'Sign-in requests if you choose LinkedIn', 'Account sign-in and display name suggestion', 'Global, including outside Singapore'],
            ['Eligible Network members', 'Your name, headline, experience and optional photo when you enable discovery. Your name and messages when you contact someone.', 'Discovery, connections and messaging', 'Where the member is'],
            ['Experts you book', 'Your display name, question, booked time and messages', 'Coffee chats', 'Where the expert is'],
          ],
        } },
        'Usage analytics stays on elo\'s own server. No analytics or advertising company receives it.',
        'elo does not send your CV or profile to employers. Jobs links you to employers\' own sites, and what you submit there falls under the employer\'s policy. Meetings run on the service the expert chooses, under that service\'s policy.',
        'Only the Support Team can access your data, and only to support you, review expert applications and reports, or keep elo safe. For support or safety investigations, authorised staff can look up your account and review relevant saved profile details, skills, CV summaries, goals, evaluations, roadmaps and job records. We log these lookups and their purpose for 90 days. We may disclose data when the law requires it, or to a company that takes over elo, under this policy.',
        '**Google data.** elo\'s use and transfer of information received from Google APIs follows the Google API Services User Data Policy, including its Limited Use requirements. We use calendar data only to plan around your busy times and to add the sessions you export. We never use it for advertising or to train AI models.',
      ] },
      { heading: '8. Transfers outside Singapore', blocks: [
        'elo\'s servers and backups are in Singapore. AI, email and calendar providers may process data elsewhere, mainly in the United States. Usage analytics stays in Singapore. Before any transfer, we make sure the recipient is bound by legally enforceable obligations, such as contract terms, to protect it to a standard comparable to the PDPA.',
      ] },
      { heading: '9. How long we keep it', blocks: [
        'We keep personal data only while we need it for the purposes above, or while the law requires.',
        { table: {
          head: ['Information', 'How long'],
          rows: [
            ['Network photo and work history', 'Until you remove them from your profile or delete your account. Deleting a CV does not remove entries saved separately to Network.'],
            ['Original CV files', 'Until you delete the CV or your account. Files uploaded under the previous 24-hour policy still expire after 24 hours.'],
            ['Job description files and links', 'Original files are not kept; the text only until extraction finishes'],
            ['Pip chats', '90 days after the last message'],
            ['Unsubmitted expert applications', '30 days after the last edit'],
            ['Declined expert applications', '30 days after the decision'],
            ['Saved CVs, extracted details and CV chats', 'Until you delete the CV or your account'],
            ['Evaluations and roadmaps', 'Until you delete them, the CV or goal they were made from, or your account'],
            ['Profile, goal, saved jobs and expert chat records', 'Until you delete them or your account'],
            ['Usage analytics', 'Anonymous Umami events for 12 months. Account-linked daily totals for up to 37 days, or until you delete your account'],
            ['Free Premium', 'The record on your account, until you delete your account. An email address we added, until we remove it or the account using it is deleted. You can ask us to remove yours.'],
            ['Interest in paid features', 'Until you delete your account. Answers in Google Forms, until we remove them; you can ask us to.'],
            ['In-app notifications', 'Your newest 200, until you clear them or delete your account'],
            ['Server logs', '30 days'],
            ['Backups', 'One backup, made every 30 days and replacing the previous one. Deleted data can remain in it for up to 30 days.'],
            ['Inactive accounts', 'Deleted after 2 years without sign-in, after 30 days\' email warning'],
          ],
        } },
        'Deleting a CV or goal also deletes the evaluations and roadmaps made from it. elo warns you before this happens. When you delete your account in the app, we delete your account and its data straight away, with the exceptions listed here. If you ask us by email instead, we finish within 20 working days and confirm by email. The backup copy is replaced within 30 days. Deleting your account does not remove responses from Google Forms. Email us to have those removed. We also keep records required by law and a short record of the deletion. It includes a random account ID, how old the account was, whether it had Premium, when it was deleted and any feedback you choose to leave. That record does not include your name or email.',
      ] },
      { heading: '10. How we protect it', blocks: [
        { list: [
          'Connections to elo use HTTPS.',
          'Passwords are stored only in hashed form. Sign-in and reset codes expire after 10 minutes and allow five attempts.',
          'Each part of elo has its own database and credentials on a private network, not reachable from the internet.',
          'CVs containing an NRIC or FIN number are rejected at upload. Detected identity numbers and contact details are masked before AI processing.',
          'Only you can see your private data in the app. Nothing about you is public.',
          'Backups are kept in Singapore and are encrypted.',
        ] },
        'No system is perfectly secure, so please use a strong, unique password.',
      ] },
      { heading: '11. Your rights', blocks: [
        { list: [
          '**Access:** ask what personal data we hold about you, and how it was used or disclosed in the past year. We reply as soon as reasonably possible. If we need more than 30 days, we will tell you in writing within 30 days when we will reply.',
          '**Correction:** edit your details in elo, or ask us to correct them. We also send the correction to any organisation we disclosed the data to in the past year, unless it no longer needs it.',
          '**Withdraw consent:** see section 5.',
          '**Marketing:** opt in or out at any time in Settings, or with the unsubscribe link.',
          '**Analytics:** switch it off at any time in Settings. Collection stops from then on; account-linked usage totals expire after 37 days and anonymous Umami events after 12 months.',
          '**Deletion:** delete CVs, goals, saved jobs and calendar connections in the app. Choose Delete account in Settings or on the acceptance screen to delete your account permanently. Section 9 explains the exceptions. You can also email elosupportsg@gmail.com from your account\'s email address, and we finish within 20 working days.',
          '**Copy of your data:** ask us for a copy of the data you gave us.',
          '**Complaints:** contact our Data Protection Officer first. You may also complain to Singapore\'s Personal Data Protection Commission (PDPC).',
        ] },
        'We do not charge for these requests.',
      ] },
      { heading: '12. Users under 18', blocks: [
        'elo is for people aged 13 and over. We cannot verify your age, so we rely on what you tell us. If you are 13 to 17:',
        { list: [
          'please use elo only with a parent\'s or guardian\'s agreement; you confirm this when you sign up;',
          'you cannot book expert chats;',
          'if you tell us you are in secondary school, usage analytics starts off, and you can change this in Settings; marketing email is always your choice;',
          'your parent or guardian can ask us, on your behalf, to access, correct or delete your data.',
        ] },
        'We do not knowingly collect personal data from anyone under 13. If we learn we have, we delete it.',
      ] },
      { heading: '13. Data breaches', blocks: [
        'We assess a suspected breach within 30 days. We notify the PDPC within 3 calendar days of deciding that a breach is notifiable: when it is likely to cause significant harm, or affects 500 or more people. If a breach is likely to cause you significant harm, we will tell you as soon as practicable, at or after the time we notify the PDPC.',
      ] },
      { heading: '14. Changes to this policy', blocks: [
        'We will post changes here with a new date. For material changes, we will email you or tell you in elo at least 5 days before they take effect. Before we introduce paid features, we will email you at least 5 days before.',
        'To keep using elo after a material change, you will need to open and accept the new privacy policy and terms. We may ask you while you are signed in or when you next sign in. We will not use your data under the new versions until you accept them. If you do not agree, you can sign out or delete your account on the acceptance screen. If you keep your account, the 2-year inactive-account rule still applies.',
      ] },
      { heading: '15. Contact us', blocks: [
        'Data Protection Officer: Bryan. Email: elosupportsg@gmail.com.',
      ] },
    ],
  },
};
