export type StudyExample = {
 name: string;
 background: string;
 skills: {
  name: string;
  status: 'match' | 'partial' | 'gap';
  evidence: string;
 }[];
 week: {
  day: string;
  minutes: number;
  task: string;
  instruction: string;
 }[];
};

export type Guide = {
 section: 'careers' | 'guides';
 slug: string;
 title: string;
 description: string;
 brief: string;
 introduction: string;
 example: StudyExample;
 exercise: {
  title: string;
  question: string;
  answer: string;
 };
 invitation: string;
};
