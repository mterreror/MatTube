package com.mat.tube;

import android.app.Application;

/** Referencia estática a la aplicación (para SharedPreferences desde clases sin Context). */
public class App extends Application {
    private static App instance;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
    }

    static App get() {
        return instance;
    }
}
