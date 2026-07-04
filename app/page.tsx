import Link from "next/link";

export default function Home() {
  return (
    <main className="page centered">
      <section className="card hero">
        <span className="eyebrow">JOBPILOT</span>
        <h1>Your job search, quietly working in the background.</h1>
        <p>
          Configure your private daily scan, then review every strong match in
          Telegram before anything is sent.
        </p>
        <Link className="button" href="/setup">
          Open setup
        </Link>
      </section>
    </main>
  );
}
