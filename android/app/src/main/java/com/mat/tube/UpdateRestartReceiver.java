package com.mat.tube;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Tras instalar una actualizacion, reabre MatTube en la nueva version. */
public class UpdateRestartReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        try {
            Intent i = new Intent(context, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            context.startActivity(i);
        } catch (Throwable ignored) { }
    }
}
