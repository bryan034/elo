import Link from 'next/link';
import { BrandLogo } from '@/components/ui/brand-logo';
import { EntryActions } from './entry-actions';
import { CareerPath } from './career-path';

const steps = [
 ['Pick a direction', 'Paste a job description or explore roles with Pip, your career guide.'],
 ['Bring your experience', 'Upload your CV or add skills from school, National Service, work and personal projects.'],
 ['Check your skills', 'Compare what the role asks for with the evidence you have. See what needs more practice.'],
 ['Plan your week', 'Choose your study time, review your roadmap and work through one task at a time.'],
];

export const questions = [
 ['Who is elo for?', 'Elo helps people planning a career in Singapore, from students and NSFs looking for their first role to working adults changing fields.'],
 ['What if I don’t know which job I want?', 'Start with Career Discovery. Pip asks about your interests and experience, then suggests directions you can explore before choosing a goal.'],
 ['Do I need a CV?', 'No. You can describe your skills and where you used them. If you have a CV, you can upload a PDF or DOCX file and review the skills elo finds.'],
 ['Can I start for free?', 'Yes. You can create a free account. Your profile shows your available usage and when your monthly limits reset.'],
 ['Who can see my CV?', 'Other members cannot access the CV you upload. Elo uses AI providers to process information for features such as CV analysis. The Privacy Policy explains what is shared and how long it is kept.'],
];

function ExamplePlan() {
 return <section id="example" className="plan-example" aria-labelledby="example-title">
  <div className="landing-width">
   <h2 id="example-title">A first week in data analysis</h2>
   <p className="plan-intro">In this example, Mei is a polytechnic graduate applying for a junior data analyst role. The job asks her to combine sales records and explain what changed.</p>
   <div className="plan-spread">
    <div className="plan-evidence">
     <h3>What Mei’s CV shows</h3>
     <dl>
      <div><dt>Excel <span className="plan-match">Demonstrated</span></dt><dd>Built a monthly sales report using pivot tables during her internship.</dd></div>
      <div><dt>SQL <span className="plan-partial">Partial</span></dt><dd>Filtered one table in a school project. The role also needs joins across tables.</dd></div>
      <div><dt>Data visualisation <span className="plan-gap">No evidence yet</span></dt><dd>Her CV has no example of presenting a trend to a team.</dd></div>
     </dl>
    </div>
    <div className="plan-week">
     <h3>Mei’s study roadmap</h3>
     <ol>
      <li><span>Monday · 25 min</span><strong>Match each sale to a customer</strong>Use a customer ID to join two sample tables in SQL.</li>
      <li><span>Wednesday · 25 min</span><strong>Check the totals</strong>Compare monthly sales with the Excel report. Look for missing or duplicated rows.</li>
      <li><span>Saturday · 30 min</span><strong>Explain one trend</strong>Chart the monthly totals and write two sentences about the biggest change.</li>
     </ol>
    </div>
   </div>
   <Link className="plan-return" href="/register">Create an account to build your own plan</Link>
  </div>
 </section>;
}

export function EntryPage() {
 return <div className="landing" id="top">
  <a href="#start" className="skip-link">Skip to content</a>
  <header className="access-header landing-width">
   <a href="#top" aria-label="Elo home"><BrandLogo/></a>
   <nav aria-label="On this page">
    <a href="#how">How it works</a>
    <a href="#example">Example<span> plan</span></a>
    <a href="#questions">FAQ</a>
   </nav>
  </header>
  <main>
   <section className="landing-hero landing-width" id="start" tabIndex={-1}>
    <div className="landing-message">
     <h1>What should I learn for my next job?</h1>
     <p>Plan your next career move in Singapore. Compare your skills with a job description and get a weekly study plan that fits your schedule.</p>
     <div className="landing-actions"><EntryActions/></div>
    </div>
    <CareerPath/>
   </section>
   <section className="landing-steps" id="how" aria-labelledby="steps-title">
    <div className="landing-width">
     <h2 id="steps-title">How elo works</h2>
     <ol>{steps.map(([name, text], index) => <li key={name}>
      <span aria-hidden="true">{index + 1}</span><h3>{name}</h3><p>{text}</p>
     </li>)}</ol>
    </div>
   </section>
   <ExamplePlan/>
   <section className="landing-faq landing-width" id="questions" aria-labelledby="faq-title">
    <h2 id="faq-title">Common questions</h2>
    <div>{questions.map(([title, answer]) => <details key={title}>
     <summary>{title}</summary><p>{answer}</p>
    </details>)}</div>
   </section>
  </main>
  <footer className="landing-width">
   <a href="#top">Back to top</a>
   <nav aria-label="Legal"><Link href="/terms">Terms of Service</Link><Link href="/privacy">Privacy Policy</Link></nav>
  </footer>
 </div>;
}
