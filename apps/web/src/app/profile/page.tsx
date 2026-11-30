import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Profile",
};

export default function ProfilePage() {
  return (
    <section className="space-y-3" aria-labelledby="profile-title">
      <h1 id="profile-title" className="font-display text-title text-ink">
        Profile
      </h1>
      <p className="font-ethiopic text-body text-ink-muted">
        ሰላም — sessions, PIN, and KYC will live here after sign-up (Day 30).
      </p>
    </section>
  );
}
