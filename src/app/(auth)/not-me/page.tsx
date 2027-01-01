import Link from 'next/link';

export const metadata = { title: 'It was not me', robots: { index: false } };

export default function NotMePage() {
  return (
    <div className="w-full max-w-md rounded-2xl border border-[#e4dfd5] bg-white p-7 shadow-[0_8px_28px_rgba(16,42,67,0.06)]">
      <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">Thanks for telling us</h1>
      <p className="mt-3 text-base leading-relaxed text-[#334e68]">
        You don’t need to do anything else. The account was not confirmed, so nobody can log in to it.
        Please don’t press “Yes, it’s me” in that email.
      </p>
      <Link href="/" className="mnx-btn-primary mt-6 w-full text-base">
        Go to MediNexora
      </Link>
    </div>
  );
}
