import React from 'react';
import { motion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';

interface StatCardProps {
  title: string;
  value: string;
  description: string;
  Icon: LucideIcon;
}

export const StatCard: React.FC<StatCardProps> = ({ title, value, description, Icon }) => {
  return (
    <motion.div
      whileHover={{ y: -4 }}
      className="flex flex-col rounded-3xl border border-[#d8e5fc] dark:border-[#294269] bg-white/90 dark:bg-[#102443]/95 p-4 shadow-[0_10px_34px_#1e56be0a] sm:p-5"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-slate-600 dark:text-[#b1c6e8] wrap-anywhere">{title}</h3>
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-blue-50 dark:bg-[#1c3964] text-blue-600 dark:text-blue-300">
          <Icon className="h-5 w-5" />
        </div>
      </div>
      <div className="mt-4 flex flex-col gap-1">
        <span className="text-lg font-semibold tracking-tight wrap-anywhere">{value}</span>
        <span className="text-xs font-medium text-slate-500 dark:text-[#a8bfdf] wrap-anywhere">{description}</span>
      </div>
    </motion.div>
  );
};
