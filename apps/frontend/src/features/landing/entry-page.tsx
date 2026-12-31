import Link from 'next/link';
import { BrandLogo } from '@/components/ui/brand-logo';
import { dataAnalyst } from '@/features/guides/data-analyst';
import { GuideLinks } from '@/features/guides/guide-links';
import { PlanSpread } from '@/features/guides/plan-spread';
import { EntryActions } from './entry-actions';
import { CareerPath } from './career-path';
import { PublicFooter } from './public-footer';
import { SectionLink } from './section-link';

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
 return <section id="example" className="plan-example" tabIndex={-1} aria-labelledby="example-title">
  <div className="landing-width">
   <h2 id="example-title">A first week in data analysis</h2>
   <p className="plan-intro">In this example, {dataAnalyst.example.background}</p>
   <PlanSpread example={dataAnalyst.example}/>
   <Link className="plan-return" href="/register">Create an account to build your own plan</Link>
  </div>
 </section>;
}

export function EntryPage() {
 return <div className="landing" id="top" tabIndex={-1}>
  <SectionLink href="#start" className="skip-link">Skip to content</SectionLink>
  <header className="access-header landing-width landing-header">
   <SectionLink href="#top" aria-label="Elo home"><BrandLogo/></SectionLink>
   <nav aria-label="On this page">
    <SectionLink href="#how">How it works</SectionLink>
    <SectionLink href="#example">Example<span> plan</span></SectionLink>
    <SectionLink href="#guides">Guides</SectionLink>
    <SectionLink href="#questions">FAQ</SectionLink>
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
   <section className="landing-steps" id="how" tabIndex={-1} aria-labelledby="steps-title">
    <div className="landing-width">
     <h2 id="steps-title">How elo works</h2>
     <ol>{steps.map(([name, text], index) => <li key={name}>
      <span aria-hidden="true">{index + 1}</span><h3>{name}</h3><p>{text}</p>
     </li>)}</ol>
    </div>
   </section>
   <ExamplePlan/>
   <GuideLinks/>
   <section className="landing-faq landing-width" id="questions" tabIndex={-1} aria-labelledby="faq-title">
    <h2 id="faq-title">Common questions</h2>
    <div>{questions.map(([title, answer]) => <details key={title}>
     <summary>{title}</summary><p>{answer}</p>
    </details>)}</div>
   </section>
  </main>
  <PublicFooter/>
 </div>;
}
