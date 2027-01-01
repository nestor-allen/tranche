import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { Button, Card, ErrorNote, PageHeader, TextField } from '../../components/ui.tsx';
import { restart, useSession } from '../../lib/session.ts';
import { fieldError, trpc } from '../../lib/trpc.ts';
import { InvestorFields, emptyInvestor } from '../investors/InvestorFields.tsx';

const Narrow = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-md space-y-5">{children}</div>;
const linkClass = 'font-semibold text-brand underline';
const PASSWORD_HINT = 'At least 12 characters.';

export function SignInPage() {
  const session = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const signIn = useMutation(trpc.auth.signIn.mutationOptions({ onSuccess: restart }));
  const submit = (event: FormEvent) => { event.preventDefault(); signIn.mutate({ email, password }); };
  return (
    <Narrow>
      <PageHeader title="Sign in" subtitle={<>Investing for the first time? <Link to="/register" className={linkClass}>Create an account</Link></>} />
      {session.data?.demoMode && <DemoAccounts />}
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <TextField label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} error={fieldError(signIn.error, 'email')} />
          <TextField label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)}
            hint="Forgot it? Ask the syndicate for a new sign-in link." />
          <ErrorNote error={signIn.error} />
          <Button type="submit" variant="primary" busy={signIn.isPending}>Sign in</Button>
        </form>
      </Card>
    </Narrow>
  );
}

function DemoAccounts() {
  const investors = useQuery(trpc.auth.demoInvestors.queryOptions());
  const enter = useMutation(trpc.auth.demoSignIn.mutationOptions({ onSuccess: restart }));
  return (
    <Card title="Explore the demo">
      <p className="mb-4 text-sm text-muted">No password needed. Everything here is made up.</p>
      <Button variant="primary" disabled={enter.isPending} onClick={() => enter.mutate({ investorId: null })}>Enter as syndicate admin</Button>
      {investors.data && investors.data.length > 0 ? (
        <>
          <h3 className="mt-5 mb-2 text-sm font-semibold">Or enter as an investor</h3>
          <div className="flex flex-wrap gap-2">
            {investors.data.map((i) => <Button key={i.id} small disabled={enter.isPending} onClick={() => enter.mutate({ investorId: i.id })}>{i.name}</Button>)}
          </div>
        </>
      ) : investors.data && <p className="mt-3 text-sm text-muted">Load the demo syndicate as the admin to get investor accounts too.</p>}
      <div className="mt-3"><ErrorNote error={enter.error ?? investors.error} /></div>
    </Card>
  );
}

export function RegisterPage() {
  const [form, setForm] = useState(emptyInvestor);
  const [password, setPassword] = useState('');
  const register = useMutation(trpc.auth.register.mutationOptions({ onSuccess: restart }));
  const submit = (event: FormEvent) => { event.preventDefault(); register.mutate({ ...form, password }); };
  return (
    <Narrow>
      <PageHeader title="Become an investor" subtitle={<>Already have an account? <Link to="/sign-in" className={linkClass}>Sign in</Link></>} />
      <Card>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <InvestorFields value={form} onChange={setForm} error={register.error} />
          <TextField label="Password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
            hint={PASSWORD_HINT} error={fieldError(register.error, 'password')} />
          <ErrorNote error={register.error} />
          <Button type="submit" variant="primary" busy={register.isPending}>Create account</Button>
        </form>
      </Card>
    </Narrow>
  );
}

/** The token sits after the #, which browsers never send to a server, so it stays out of access logs. */
export function SetPasswordPage() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [password, setPassword] = useState('');
  const accept = useMutation(trpc.auth.acceptLink.mutationOptions({ onSuccess: restart }));
  const submit = (event: FormEvent) => { event.preventDefault(); accept.mutate({ token, password }); };
  return (
    <Narrow>
      <PageHeader title="Choose your password" subtitle="This link works once. Setting a password signs you out everywhere else." />
      <Card>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <TextField label="New password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
            hint={PASSWORD_HINT} error={fieldError(accept.error, 'password')} />
          <ErrorNote error={accept.error} />
          <Button type="submit" variant="primary" busy={accept.isPending}>Save and sign in</Button>
        </form>
      </Card>
    </Narrow>
  );
}
