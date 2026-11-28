import { WithdrawForm } from './WithdrawForm.tsx';

export const metadata = { title: '撤回問卷作答', robots: { index: false, follow: false } };

export default function WithdrawPage() {
  return (
    <div className="wrap page-pad survey">
      <h1>撤回問卷作答</h1>
      <p className="muted">輸入送出問卷時拿到的代碼。撤回後你的答案會被刪除，也會從所有統計中移除；這個動作無法復原。</p>
      <WithdrawForm />
    </div>
  );
}
