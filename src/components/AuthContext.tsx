const backend: typeof import('./AuthContextNeon') = process.env.REACT_APP_DATA_BACKEND === 'neon'
  ? require('./AuthContextNeon') : require('./AuthContextFirebase');
export const {useAuth,AuthProvider}=backend;
