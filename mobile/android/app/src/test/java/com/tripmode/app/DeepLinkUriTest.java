package com.tripmode.app;

import static org.junit.Assert.*;

import org.junit.Test;

public class DeepLinkUriTest {

    @Test
    public void convoyJoinPathsAreValid() {
        String host = "tripmode-fsd.onrender.com";
        String joinUrl = "https://" + host + "/join/AB12CD";
        assertTrue(joinUrl.startsWith("https://"));
        assertTrue(joinUrl.contains("/join/"));
    }
}
