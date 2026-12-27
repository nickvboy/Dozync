package com.example.dosezy.notifications.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PhotonAddressSearchTest {
    @Test
    fun parsesPlaceAndStreetAddressWithGeoJsonCoordinateOrder() {
        val results = PhotonAddressSearch.parse(
            """{"features":[
                {"geometry":{"type":"Point","coordinates":[2.2945,48.8584]},
                 "properties":{"name":"Eiffel Tower","city":"Paris","country":"France"}},
                {"geometry":{"type":"Point","coordinates":[-0.127,51.503]},
                 "properties":{"housenumber":"10","street":"Downing Street","city":"London"}}
            ]}"""
        )
        assertEquals("Eiffel Tower, Paris, France", results[0].label)
        assertEquals(48.8584, results[0].latitude, 0.0)
        assertEquals(2.2945, results[0].longitude, 0.0)
        assertEquals("10 Downing Street", results[1].name)
    }

    @Test
    fun ignoresInvalidGeometryAndCoordinates() {
        assertTrue(PhotonAddressSearch.parse(
            """{"features":[
                {"geometry":{"type":"Point","coordinates":[2,95]},"properties":{"name":"Invalid"}},
                {"geometry":{"type":"LineString","coordinates":[2,3]},"properties":{"name":"Invalid"}},
                {"geometry":{"type":"Point","coordinates":[2,3]},"properties":{}}
            ]}"""
        ).isEmpty())
    }
}
