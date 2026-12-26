package com.asrm.reminders;

import android.app.*;
import android.content.*;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import org.json.*;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name="WordReminders",permissions=@Permission(alias="alerts",strings={"android.permission.POST_NOTIFICATIONS"}))
public class WordReminders extends Plugin {
    private static final String KEY="word_reminders_v1";
    private static final String CHANNEL="word_reminders";
    private static final long DAY=86400000L;

    private static boolean allowed(Context c) {
        NotificationManager n=c.getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=26) {
            n.createNotificationChannel(new NotificationChannel(CHANNEL,"Reminders",NotificationManager.IMPORTANCE_DEFAULT));
            if(n.getNotificationChannel(CHANNEL).getImportance()==NotificationManager.IMPORTANCE_NONE)return false;
        }
        return NotificationManagerCompat.from(c).areNotificationsEnabled();
    }

    private static void sync(Context c, JSONArray list) throws Exception {
        long now=System.currentTimeMillis(), earliest=Long.MAX_VALUE;
        boolean enabled=allowed(c);
        for(int i=0;i<list.length();i++){
            JSONObject r=list.getJSONObject(i);
            long due=r.getLong("due"),period=r.getLong("days")*DAY;
            if(due<=now && !r.optBoolean("done") && enabled) {
                Intent launch=c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
                NotificationCompat.Builder b=new NotificationCompat.Builder(c,CHANNEL)
                    .setSmallIcon(android.R.drawable.ic_popup_reminder)
                    .setContentTitle("The Word reminder").setContentText(r.getString("label"))
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setAutoCancel(true);
                if(launch!=null)b.setContentIntent(PendingIntent.getActivity(c,0,launch,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT));
                c.getSystemService(NotificationManager.class).notify(r.getString("id"),1,b.build());
                if(period==0)r.put("done",true);
                else {due+=((now-due)/period+1)*period;r.put("due",due);}
            }
            if(!r.optBoolean("done"))earliest=Math.min(earliest,due);
        }
        Context app=c.getApplicationContext();
        if(!app.getSharedPreferences(KEY,0).edit().putString("items",list.toString()).commit())throw new IllegalStateException();
        AlarmManager alarms=c.getSystemService(AlarmManager.class);
        PendingIntent wake=PendingIntent.getBroadcast(c,0,new Intent(c,Wake.class),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        WorkManager wm=WorkManager.getInstance(app);
        if(earliest==Long.MAX_VALUE){
            alarms.cancel(wake);wm.cancelUniqueWork(KEY);
        }else{
            wm.enqueueUniquePeriodicWork(KEY,ExistingPeriodicWorkPolicy.KEEP,
                new PeriodicWorkRequest.Builder(Recovery.class,6,TimeUnit.HOURS).build());
            if(earliest>now)alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,earliest,wake);
            else alarms.cancel(wake);
        }
    }
    private static synchronized JSObject change(Context c,String action,PluginCall call) throws Exception {
        JSONArray list=new JSONArray(c.getSharedPreferences(KEY,0).getString("items","[]"));
        long now=System.currentTimeMillis();
        for(int i=list.length()-1;i>=0;i--){
            JSONObject r=list.getJSONObject(i);
            if(("remove".equals(action)&&r.getString("id").equals(call.getString("id"))) ||
               (r.optBoolean("done")&&now-r.getLong("due")>7*DAY)){
                if("remove".equals(action))c.getSystemService(NotificationManager.class).cancel(r.getString("id"),1);
                list.remove(i);
            }
        }
        if("add".equals(action)){
            String label=call.getString("label","").trim();
            long due=call.getData().optLong("due",0L);
            int days=call.getInt("days",-1);
            if(!allowed(c)||list.length()>=100||label.isEmpty()||label.length()>120||due<=now||due>253402300799999L||days<0||days>3650)throw new IllegalArgumentException();
            list.put(new JSONObject().put("id",UUID.randomUUID().toString()).put("due",due).put("label",label).put("days",days));
        }
        sync(c,list);
        JSObject result=new JSObject();result.put("items",list);result.put("enabled",allowed(c));return result;
    }
    private void execute(PluginCall call,String action){
        try{call.resolve(change(getContext(),action,call));}
        catch(Exception e){call.reject("Reminder update failed. Check notification access and reload the list.");}
    }
    @PluginMethod public void list(PluginCall call){execute(call,"list");}
    @PluginMethod public void remove(PluginCall call){execute(call,"remove");}
    @PluginMethod public void add(PluginCall call){
        if(Build.VERSION.SDK_INT>=33 && getPermissionState("alerts")!=PermissionState.GRANTED)
            requestPermissionForAlias("alerts",call,"afterPermission");
        else afterPermission(call);
    }
    @PermissionCallback private void afterPermission(PluginCall call){
        if(!allowed(getContext()))call.reject("Notifications disabled");
        else execute(call,"add");
    }
    public static class Wake extends BroadcastReceiver {
        @Override public void onReceive(Context c,Intent intent){
            PendingResult result=goAsync();
            new Thread(()->{try{change(c,"refresh",null);}catch(Exception ignored){}finally{result.finish();}}).start();
        }
    }
    public static class Recovery extends Worker {
        public Recovery(Context c,WorkerParameters p){super(c,p);}
        @Override public Result doWork(){
            try{change(getApplicationContext(),"refresh",null);return Result.success();}
            catch(Exception e){return Result.retry();}
        }
    }
}
