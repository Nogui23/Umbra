package io.github.nogui23.umbra

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * After Umbra updates itself (Android 12+, see Bridge.installSession) the system closes it and does not let it open
 * again on its own; a notification offers to open the new version. Only for updates started from the app.
 */
class UpdateReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val version = prefs.getString(KEY, null) ?: return
        prefs.edit().remove(KEY).apply()
        AppLog.init(context)
        AppLog.write("update", "Umbra actualizada a $version")
        if (Build.VERSION.SDK_INT >= 26) {
            // Its own channel, shown on top of the screen: the user has just accepted the update and is waiting for it.
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, Text.t("Actualizaciones"), NotificationManager.IMPORTANCE_HIGH))
        }
        val open = PendingIntent.getActivity(context, 1, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(context)
        val n = builder.setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(Text.t("Umbra se ha actualizado"))
            .setContentText(Text.t("Pulsa para abrir la versión {0}.", version))
            .setContentIntent(open).setAutoCancel(true)
            .apply { @Suppress("DEPRECATION") setPriority(Notification.PRIORITY_HIGH) }.build()
        try {
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(NOTIFICATION_ID, n)
        } catch (_: SecurityException) { }
    }

    companion object {
        private const val PREFS = "update"
        private const val CHANNEL = "updates"
        private const val KEY = "installing"
        private const val NOTIFICATION_ID = 2

        /** Remembers that the app is installing this version, so that the notification appears once it is in. */
        fun expect(context: Context, version: String) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, version).commit()
        }
    }
}
