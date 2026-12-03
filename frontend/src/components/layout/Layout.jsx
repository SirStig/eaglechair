import { useState, useEffect } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import Header, { MobileMenu } from './Header';
import Footer from './Footer';
import { useAuthStore } from '../../store/authStore';
import { useCartStore } from '../../store/cartStore';
import { loadContentData } from '../../utils/contentDataLoader';
import { SupportChatProvider } from '../support/SupportChatProvider';
import SupportChat from '../support/SupportChat';

const Layout = () => {
  // Note: no blanket image preloading here. It competed with the hero (LCP)
  // image and fetched full-size originals that pages no longer render (they
  // use responsive srcset variants).
  useEffect(() => {
    loadContentData();
  }, []);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const navigate = useNavigate();
  const { user, logout } = useAuthStore();
  
  // Subscribe to cart state properly - this will trigger re-renders on cart changes
  const cartItemCount = useCartStore((state) => {
    const items = state.isAuthenticated && state.backendCart 
      ? (state.backendCart.items || [])
      : state.guestItems;
    return items.reduce((sum, item) => sum + item.quantity, 0);
  });

  useEffect(() => {
    if (isMobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }

    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileMenuOpen]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleSearch = (e, options = {}) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/search?q=${encodeURIComponent(searchQuery)}`);
      if (options.closeMenu) {
        setIsMobileMenuOpen(false);
      }
    }
  };

  // Eagle Chair chat's provider lives here: Layout stays mounted across public
  // routes, so the thread survives following a product link. Admin and auth
  // pages render outside Layout and never show the chat.
  return (
    <SupportChatProvider isMobileMenuOpen={isMobileMenuOpen}>
    <div className="flex flex-col min-h-screen bg-dark-800">
      <Header isMobileMenuOpen={isMobileMenuOpen} setIsMobileMenuOpen={setIsMobileMenuOpen} />
      <MobileMenu 
        isMobileMenuOpen={isMobileMenuOpen} 
        setIsMobileMenuOpen={setIsMobileMenuOpen}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        handleSearch={handleSearch}
        user={user}
        logout={logout}
        cartItemCount={cartItemCount}
      />
      <main className="flex-grow pt-[var(--header-height)]">
        <Outlet />
      </main>
      <Footer />
      <SupportChat />
    </div>
    </SupportChatProvider>
  );
};

export default Layout;

