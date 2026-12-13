const RULES: [string, (password: string) => boolean][] = [
 ['At least 8 characters', password => password.length >= 8],
 ['1 capital letter', password => /\p{Lu}/u.test(password)],
 ['1 special character', password => /[^\p{L}\p{N}\s]/u.test(password)],
];
export const meetsPasswordRules = (password: string) => RULES.every(([, met]) => met(password));
export function PasswordRules({ password }: { password: string }) {
 return <ul className="password-rules">{RULES.map(([label, met]) => <li key={label} className={met(password) ? 'met' : undefined}>{label}<span className="visually-hidden">{met(password) ? ' (met)' : ' (not met)'}</span></li>)}</ul>;
}
