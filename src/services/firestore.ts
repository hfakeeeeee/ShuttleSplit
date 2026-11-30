// Build-time selection keeps Firebase available for a deliberate fallback.
const backend: typeof import('./firebase-store') = process.env.REACT_APP_DATA_BACKEND === 'neon'
  ? require('./neon-store') : require('./firebase-store');
export const {subscribePlayers,addPlayerDb,removePlayerDb,subscribeTeams,saveTeamDb,deleteTeamDb,
 subscribeSessions,setSessionDb,updateDispatchDb,deleteSessionDb,subscribeBillingMonths,saveBillingMonthDb,
 deleteBillingMonthDataDb,subscribeSettings,saveSettingsDb,subscribeSessionSettings,saveSessionSettingsDb,
 subscribeSystemLogs,saveSystemLogDb,deleteSystemLogDb}=backend;
