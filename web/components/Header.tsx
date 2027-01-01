'use client';
import Link from 'next/link';
import { logout } from '@/lib/api';

export default function Header() {
  return (
    <div className="header">
      <Link href="/jobs"><strong>ProofHire</strong></Link>
      <button className="secondary" onClick={() => void logout()}>Log out</button>
    </div>
  );
}
