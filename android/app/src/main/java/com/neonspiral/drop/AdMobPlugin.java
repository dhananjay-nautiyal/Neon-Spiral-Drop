package com.neonspiral.drop;

import android.app.Activity;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.interstitial.InterstitialAd;
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback;

/**
 * Minimal AdMob plugin (banner + interstitial), used only inside the Android app.
 * IDs below are Google's TEST ids — replace with your real AdMob App ID (AndroidManifest)
 * and ad unit IDs before publishing real ads.
 */
@CapacitorPlugin(name = "AdMob")
public class AdMobPlugin extends Plugin {

    private static final String BANNER_ID = "ca-app-pub-3940256099942544/6300978111";        // TODO real banner unit
    private static final String INTERSTITIAL_ID = "ca-app-pub-3940256099942544/1033173712";  // TODO real interstitial unit

    private InterstitialAd interstitialAd;
    private AdView bannerView;

    @Override
    public void load() {
        Activity act = getActivity();
        if (act != null) {
            MobileAds.initialize(act, status -> loadInterstitial());
        }
    }

    private void loadInterstitial() {
        Activity act = getActivity();
        if (act == null) return;
        InterstitialAd.load(act, INTERSTITIAL_ID, new AdRequest.Builder().build(),
            new InterstitialAdLoadCallback() {
                @Override public void onAdLoaded(InterstitialAd ad) { interstitialAd = ad; }
                @Override public void onAdFailedToLoad(LoadAdError error) { interstitialAd = null; }
            });
    }

    @PluginMethod
    public void showInterstitial(PluginCall call) {
        Activity act = getActivity();
        if (act == null) { call.resolve(); return; }
        act.runOnUiThread(() -> {
            if (interstitialAd != null) {
                interstitialAd.setFullScreenContentCallback(new FullScreenContentCallback() {
                    @Override public void onAdDismissedFullScreenContent() {
                        interstitialAd = null;
                        loadInterstitial(); // pre-load the next one
                    }
                });
                interstitialAd.show(act);
            } else {
                loadInterstitial();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void showBanner(PluginCall call) {
        Activity act = getActivity();
        if (act == null) { call.resolve(); return; }
        act.runOnUiThread(() -> {
            try {
                if (bannerView == null) {
                    bannerView = new AdView(act);
                    bannerView.setAdUnitId(BANNER_ID);
                    bannerView.setAdSize(AdSize.BANNER);
                    FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    params.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
                    ViewGroup decor = (ViewGroup) act.getWindow().getDecorView();
                    decor.addView(bannerView, params);
                    bannerView.loadAd(new AdRequest.Builder().build());
                }
                bannerView.setVisibility(View.VISIBLE);
            } catch (Exception ignored) { }
            call.resolve();
        });
    }

    @PluginMethod
    public void hideBanner(PluginCall call) {
        Activity act = getActivity();
        if (act != null && bannerView != null) {
            act.runOnUiThread(() -> bannerView.setVisibility(View.GONE));
        }
        call.resolve();
    }
}
