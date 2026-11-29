'use client';
import Link from 'next/link';
import { setToken } from '@/lib/api';

export default function Header() {
  function logout() {
    setToken(null);
    window.location.href = '/';
  }
  return (
    <div className="header">
      <Link href="/jobs"><strong>ProofHire</strong></Link>
      <button className="secondary" onClick={logout}>Log out</button>
    </div>
  );
}
