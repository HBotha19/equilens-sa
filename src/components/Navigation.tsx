import React from 'react';
import { PieChart, AlertTriangle, Target, UserCircle2, ShieldCheck } from 'lucide-react';

export type TabId = 'xray' | 'tfsa' | 'leakage' | 'simulator' | 'profile';

interface NavigationProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
}

// iOS frosted-glass tab bar. No notification badges: a red counter on every launch is noise
export const Navigation: React.FC<NavigationProps> = ({ activeTab, onSelectTab }) => {
  const tabs: { id: TabId; label: string; icon: typeof PieChart }[] = [
    { id: 'xray', label: 'X-Ray', icon: PieChart },
    { id: 'tfsa', label: 'TFSA', icon: ShieldCheck },
    { id: 'leakage', label: 'Leakage', icon: AlertTriangle },
    { id: 'simulator', label: 'Simulator', icon: Target },
    { id: 'profile', label: 'Profile', icon: UserCircle2 },
  ];

  return (
    <nav
      aria-label="Bottom Navigation"
      className="fixed bottom-0 left-0 right-0 z-40 bg-white/85 backdrop-blur-xl border-t border-black/[0.08] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="max-w-md mx-auto grid grid-cols-5 items-center h-[52px]">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          const Icon = tab.icon;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-label={tab.label}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center h-full gap-0.5 transition-colors cursor-pointer ${
                isActive ? 'text-[#007AFF]' : 'text-[#8E8E93] hover:text-black'
              }`}
            >
              <Icon className="w-6 h-6" strokeWidth={isActive ? 2.2 : 1.8} />
              <span className="text-[10px] font-medium leading-none whitespace-nowrap">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
