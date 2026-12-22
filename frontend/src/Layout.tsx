import { useLayoutEffect } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigationType } from "react-router";

// The frame every page shares: the header stays, and <Outlet /> is replaced
// by the page that matches the URL.
export default function Layout() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();

  // A new page opens at its top. Back and Forward (POP) are left to the browser,
  // which returns to where the page was scrolled.
  useLayoutEffect(() => {
    if (navigationType !== "POP") {
      window.scrollTo(0, 0);
    }
  }, [pathname, navigationType]);

  return (
    <>
      <header className="site-header">
        <div className="site-header-inner">
          <Link to="/" className="brand">
            חופשה <span>לפי תקציב</span>
          </Link>
          <nav>
            <NavLink to="/" end>
              חיפוש
            </NavLink>
            <NavLink to="/history">החיפושים שלי</NavLink>
            <NavLink to="/data-quality">איכות הנתונים</NavLink>
          </nav>
        </div>
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}
