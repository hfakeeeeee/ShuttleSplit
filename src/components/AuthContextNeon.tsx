import React,{createContext,useContext,useState,ReactNode} from 'react';
import {request,revoke,setEditorToken,setDiagnosticsToken} from '../services/neon-client';
interface User {uid:string;email:string|null}
interface AuthContextType {
 isLocked:boolean;setIsLocked:(locked:boolean)=>void;unlockApp:(password:string)=>Promise<boolean>|boolean;
 user:User|null;loading:boolean;login:(email:string,password:string)=>Promise<void>;logout:()=>Promise<void>;
}
const Context=createContext<AuthContextType|undefined>(undefined);
export function useAuth(){const context=useContext(Context);if(!context)throw Error('useAuth must be used within an AuthProvider');return context;}
export function AuthProvider({children}:{children:ReactNode}){
 const [isLocked,locked]=useState(true);const [user,setUser]=useState<User|null>(null);
 const unlockApp=async(password:string)=>{try{const result=await request<{token:string}>('/api/auth/unlock',{password});setEditorToken(result.token);locked(false);return true;}catch{return false;}};
 const setIsLocked=(value:boolean)=>{if(value){void revoke('editor').catch(()=>{});setEditorToken('');}locked(value);};
 const login=async(email:string,password:string)=>{const result=await request<{token:string;user:User}>('/api/auth/diagnostics',{email,password});setDiagnosticsToken(result.token);setUser(result.user);};
 const logout=async()=>{try{await revoke('diagnostics');}finally{setUser(null);}};
 return <Context.Provider value={{isLocked,setIsLocked,unlockApp,user,loading:false,login,logout}}>{children}</Context.Provider>;
}
