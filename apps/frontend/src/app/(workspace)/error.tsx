"use client";
import Link from 'next/link';

export default function WorkspaceError({ reset }: { reset: () => void }) {
 return <section className="card pad">
  <h1>We couldn’t open this page</h1>
  <p role="alert">Try again or return to Home to continue.</p>
  <div className="row">
   <button type="button" className="btn pri" onClick={reset}>Try again</button>
   <Link href="/dashboard" className="btn ghost">Go home</Link>
  </div>
 </section>;
}
