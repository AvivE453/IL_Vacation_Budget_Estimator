import { useLayoutEffect } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigationType } from "react-router";

// The frame every page shares: the header stays, and <Outlet /> is replaced
// by the page that matches the URL.
export default function Layout() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();

  // A new page opens at its top. Back and Forward (POP) are left to the browser,
  // which returns to where the page was scrolled. Only pathname is a dependency: picking a hotel
  // tier or a date changes navigationType too, on the same page.
  useLayoutEffect(() => {
    if (navigationType !== "POP") {
      window.scrollTo(0, 0);
    }
  }, [pathname]);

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
          </nav>
        </div>
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}
