import React, { useState } from 'react';
import { db } from '../../lib/firebase';
import { doc, updateDoc } from 'firebase/firestore';
import { saveAppConfig } from '../../lib/config';
import { 
  BookOpen, 
  Shield, 
  Lightbulb, 
  Award, 
  MessageSquare, 
  Save, 
  CheckCircle2, 
  RefreshCw,
  Target
} from 'lucide-react';

export function AdminNoticesBapSection(props: any) {
  const {
    adminTab,
    appConfig = {},
    onChangeConfig = () => {}
  } = props;

  const [corporateGuideValues, setCorporateGuideValues] = useState({
    rules: appConfig.corporateGuide?.rules || '',
    futurePlans: appConfig.corporateGuide?.futurePlans || '',
    mission: appConfig.corporateGuide?.mission || '',
    feedback: appConfig.corporateGuide?.feedback || '',
  });

  const [savingField, setSavingField] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (adminTab !== 'notices') return null;

  const handleSaveField = async (fieldKey: string) => {
    setSavingField(fieldKey);
    setSuccessMsg(null);
    try {
      const updatedGuide = {
        ...(appConfig.corporateGuide || { rules: '', futurePlans: '', mission: '', feedback: '' }),
        [fieldKey]: corporateGuideValues[fieldKey as keyof typeof corporateGuideValues]
      };
      const updatedConfig = {
        ...appConfig,
        corporateGuide: updatedGuide
      };
      await saveAppConfig(updatedConfig);
      onChangeConfig(updatedConfig);
      setSuccessMsg(fieldKey);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err: any) {
      alert('সংরক্ষণ করতে সমস্যা হয়েছে: ' + (err?.message || err));
    } finally {
      setSavingField(null);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto animate-fade-in text-slate-900 text-left font-sans p-2 sm:p-4">
      {/* Header Card */}
      <div className="bg-white border-2 border-emerald-600 rounded-3xl p-5 sm:p-7 shadow-xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-emerald-100/50 rounded-full blur-3xl pointer-events-none" />
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 bg-emerald-100 border border-emerald-300 text-emerald-800 rounded-2xl flex items-center justify-center shrink-0 shadow-sm">
            <Target className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-emerald-950">
              BNB লক্ষ্যমাত্রা ও কর্পোরেট গাইড কন্ট্রোল প্যানেল
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              ইউজারদের অ্যাপে প্রদর্শিত লক্ষ্যমাত্রা, নিয়মকানুন ও ভবিষ্যৎ প্ল্যানসমূহ এখান থেকে পরিচালনা করুন।
            </p>
          </div>
        </div>

        {successMsg && (
          <div className="mt-4 bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs p-3.5 rounded-xl font-bold flex items-center gap-2 animate-pulse">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>সফলভাবে লক্ষ্যমাত্রা ও কর্পোরেট গাইড আপডেট করা হয়েছে!</span>
          </div>
        )}
      </div>

      {/* 4 Editable Sections */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {[
          { key: 'rules', title: 'সেকশন ১: অ্যাপসের নিয়মকানুন (Rules)', icon: Shield, color: 'text-amber-700 bg-amber-50 border-amber-200' },
          { key: 'futurePlans', title: 'সেকশন ২: ভবিষ্যৎ প্ল্যান (Future Plans)', icon: Lightbulb, color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
          { key: 'mission', title: 'সেকশন ৩: লক্ষ্য ও উদ্দেশ্য (Mission & Vision)', icon: Award, color: 'text-violet-700 bg-violet-50 border-violet-200' },
          { key: 'feedback', title: 'সেকশন ৪: যোগাযোগ ও মতামত (Contact & Feedback)', icon: MessageSquare, color: 'text-blue-700 bg-blue-50 border-blue-200' }
        ].map(sec => {
          const SubIcon = sec.icon;
          const val = corporateGuideValues[sec.key as keyof typeof corporateGuideValues];
          return (
            <div key={sec.key} className="bg-white border-2 border-slate-200 hover:border-emerald-500 rounded-3xl p-5 space-y-3 shadow-sm text-left transition">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className={`p-2.5 rounded-xl border ${sec.color} shadow-3xs`}>
                    <SubIcon className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <h4 className="text-xs sm:text-sm font-black text-slate-900">{sec.title}</h4>
                </div>
              </div>

              <textarea
                rows={5}
                value={val}
                onChange={(e) => setCorporateGuideValues(prev => ({ ...prev, [sec.key]: e.target.value }))}
                placeholder="এই সেকশনের বিস্তারিত বিবরণ এখানে লিখুন..."
                className="w-full bg-slate-50 border border-slate-300 rounded-2xl p-3.5 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-medium leading-relaxed"
              />

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => setCorporateGuideValues(prev => ({ ...prev, [sec.key]: '' }))}
                  className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-black rounded-xl border border-rose-200 transition cursor-pointer"
                >
                  খালি করুন (Clear)
                </button>

                <button
                  type="button"
                  disabled={savingField === sec.key}
                  onClick={() => handleSaveField(sec.key)}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black rounded-xl transition cursor-pointer flex items-center gap-1.5 shadow-md disabled:opacity-50"
                >
                  {savingField === sec.key ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>সেভ করুন</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
