// Shared frame for the product screens (login, jobs, results, candidate test). The landing page sits outside it.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <main className="app-shell">{children}</main>;
}
