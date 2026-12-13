import { useState, useEffect } from 'react';
import { ThemeProvider } from './contexts/ThemeContext';
import Header from './components/Layout/Header';
import Footer from './components/Layout/Footer';
import WhatsAppButton from './components/Layout/WhatsAppButton';
import Home from './pages/Home';
import About from './pages/About';
import Team from './pages/Team';
import Services from './pages/Services';
import Campaigns from './pages/Campaigns';
import Blog from './pages/Blog';
import Contact from './pages/Contact';
import ImpactHub from './pages/ImpactHub';
import ESG from './pages/ESG';

type Page = 'home' | 'about' | 'team' | 'services' | 'campaigns' | 'blog' | 'contact' | 'impact' | 'esg';

const pages: Page[] = ['home', 'about', 'team', 'services', 'campaigns', 'blog', 'contact', 'impact', 'esg'];

const pageTitles: Record<Page, string> = {
  home: 'Home', about: 'About', team: 'Team', services: 'Services',
  campaigns: 'Campaigns & Partners', blog: 'Blog', contact: 'Contact',
  impact: 'Impact Hub', esg: 'ESG activity summary',
};

function pageFromLocation(): Page {
  const requested = window.location.hash.replace(/^#\/?/, '') || 'home';
  return pages.includes(requested as Page) ? requested as Page : 'home';
}

function App() {
  const [currentPage, setCurrentPage] = useState<Page>(pageFromLocation);

  useEffect(() => {
    const syncPageFromLocation = () => setCurrentPage(pageFromLocation());
    window.addEventListener('popstate', syncPageFromLocation);
    window.addEventListener('hashchange', syncPageFromLocation);
    return () => {
      window.removeEventListener('popstate', syncPageFromLocation);
      window.removeEventListener('hashchange', syncPageFromLocation);
    };
  }, []);

  const handleNavigate = (page: string) => {
    if (!pages.includes(page as Page)) return;
    const nextPage = page as Page;
    const nextHash = nextPage === 'home' ? '' : '#/' + nextPage;
    if (window.location.hash !== nextHash) {
      window.history.pushState(null, '', window.location.pathname + window.location.search + nextHash);
    }
    setCurrentPage(nextPage);
  };

  useEffect(() => {
    document.title = pageTitles[currentPage] + ' | Go Green Mates';
    window.scrollTo(0, 0);
  }, [currentPage]);

  const renderPage = () => {
    switch (currentPage) {
      case 'home':
        return <Home />;
      case 'about':
        return <About />;
      case 'team':
        return <Team />;
      case 'services':
        return <Services />;
      case 'campaigns':
        return <Campaigns />;
      case 'blog':
        return <Blog />;
      case 'contact':
        return <Contact />;
      case 'impact':
        return <ImpactHub />;
      case 'esg':
        return <ESG />;
      default:
        return <Home />;
    }
  };

  return (
    <ThemeProvider>
      <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors">
        <Header currentPage={currentPage} onNavigate={handleNavigate} />
        <main className="pt-20">
          {renderPage()}
        </main>
        <Footer onNavigate={handleNavigate} />
        <WhatsAppButton />
      </div>
    </ThemeProvider>
  );
}

export default App;
